import { createHash } from 'node:crypto';
import { Router, type ErrorRequestHandler } from 'express';
import type { Database } from './app.js';
import type { authentication, User } from './auth.js';
import { accessDecision, organizationState, usageSnapshot, type Clock, type OrganizationState } from './access.js';
import { audit, id, InputError, transaction } from './management-db.js';

type BillingPlan = {
  id: number; plan_id: number; seed_key: string | null; display_name: string; description: string;
  version_number: number; monthly_price_cents: number; export_limit: number; features: { key: string; name: string }[];
};
const catalogSql = `SELECT v.id,v.plan_id,p.seed_key,v.display_name,v.description,v.version_number,v.monthly_price_cents,v.export_limit,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('key',f.key,'name',f.name) ORDER BY f.name)
    FROM plan_entitlements e JOIN features f ON f.id=e.feature_id WHERE e.plan_version_id=v.id AND e.enabled),'[]'::jsonb) AS features
  FROM plans p JOIN plan_versions v ON v.plan_id=p.id WHERE p.archived_at IS NULL AND v.status='published'
  AND v.id=(SELECT id FROM plan_versions WHERE plan_id=p.id AND status='published' ORDER BY version_number DESC LIMIT 1)`;

function currentPlan(state: OrganizationState) {
  return { plan_id: state.plan_id, version_id: state.plan_version_id, display_name: state.plan_name,
    version_number: state.version_number, monthly_price_cents: state.monthly_price_cents,
    export_limit: state.export_limit, status: state.status, features: state.features };
}

function decisions(state: OrganizationState) {
  return { reports: accessDecision(state, 'view_reports'), summary: accessDecision(state, 'expanded_summary'), export: accessDecision(state, 'export_csv') };
}

function confirmationToken(state: OrganizationState, versionId: number) {
  // Optimistic confirmation binds the selected version to the subscription shown
  // in the preview. Usage may advance in another tab and is re-read at commit.
  return createHash('sha256').update(JSON.stringify([state.id, state.plan_version_id, state.status, state.changed_at, versionId])).digest('hex');
}

function bodyFields(body: unknown, allowed: string[]): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((field) => !allowed.includes(field))) {
    throw new InputError('Send only the fields shown in the plan-change form.');
  }
  return body as Record<string, unknown>;
}

async function targetPlan(client: Database, versionId: number): Promise<BillingPlan> {
  const target = (await client.query(`${catalogSql} AND v.id=$1 FOR SHARE OF p,v`, [versionId])).rows[0];
  if (!target) throw new InputError('That plan is no longer available. Reload Billing and preview an active published plan.', 409);
  return target as unknown as BillingPlan;
}

function preview(state: OrganizationState, target: BillingPlan) {
  const changed = state.plan_version_id !== target.id || state.status !== 'active';
  const kind = !changed ? 'No change' : state.plan_version_id === target.id ? 'Reactivate plan'
    : target.seed_key === 'free' ? 'Return to Free'
    : target.monthly_price_cents > (state.monthly_price_cents ?? 0) ? 'Upgrade'
    : target.monthly_price_cents < (state.monthly_price_cents ?? 0) ? 'Downgrade' : 'Change plan version';
  const next: OrganizationState = { ...state, plan_id: target.plan_id, plan_version_id: target.id, plan_name: target.display_name,
    version_number: target.version_number, monthly_price_cents: target.monthly_price_cents, export_limit: target.export_limit,
    status: 'active', version_status: 'published', features: target.features };
  return { current: currentPlan(state), target, changed, kind, confirmationToken: confirmationToken(state, target.id),
    usage: usageSnapshot(next), access: decisions(next),
    explanation: changed ? `${kind} to ${target.display_name} v${target.version_number} takes effect immediately. No payment is collected. Consumed usage is preserved.`
      : 'This published plan version is already active. No subscription change is needed.' };
}

export function billing(database: Database, auth: ReturnType<typeof authentication>, clock?: Clock) {
  const router = Router();
  router.use(auth.load, auth.requireUser, (_request, response, next) => {
    const user = response.locals.user as User;
    if (user.role !== 'customer' || !user.organization_id) {
      response.status(403).json({ error: 'Billing is available to customers for their own organization. Managers can assign demonstration plans from customer details.' }); return;
    }
    next();
  });
  async function inBilling<T>(user: User, action: (client: Database, state: OrganizationState) => Promise<T>) {
    return transaction(database, async (client) => {
      // Exports and manager assignments acquire this same lock.
      await client.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [user.organization_id]);
      return action(client, await organizationState(client, user.organization_id!, clock));
    });
  }
  router.get('/', async (_request, response) => {
    const result = await inBilling(response.locals.user, async (client, state) => ({
      organization: { id: state.id, name: state.name }, current: currentPlan(state), usage: usageSnapshot(state), access: decisions(state),
      plans: (await client.query(`${catalogSql} ORDER BY v.monthly_price_cents,v.display_name,v.id`)).rows,
    }));
    response.json(result);
  });
  router.post('/preview', auth.csrf, async (request, response) => {
    const body = bodyFields(request.body, ['versionId']);
    const versionId = id(body.versionId);
    const result = await inBilling(response.locals.user, async (client, state) => preview(state, await targetPlan(client, versionId)));
    response.json(result);
  });
  router.post('/change', auth.csrf, async (request, response) => {
    const body = bodyFields(request.body, ['versionId', 'confirmationToken', 'confirmed']);
    const versionId = id(body.versionId);
    if (body.confirmed !== true || typeof body.confirmationToken !== 'string' || !/^[a-f0-9]{64}$/.test(body.confirmationToken)) {
      throw new InputError('Preview the plan and explicitly confirm the demonstration change.');
    }
    const user = response.locals.user as User;
    const result = await inBilling(user, async (client, state) => {
      const target = await targetPlan(client, versionId);
      if (body.confirmationToken !== confirmationToken(state, versionId)) throw new InputError('Your subscription changed after this preview. Preview the plan again before confirming.', 409);
      const change = preview(state, target);
      if (change.changed) {
        await client.query(`INSERT INTO subscriptions(organization_id,plan_version_id,status) VALUES ($1,$2,'active')
          ON CONFLICT (organization_id) DO UPDATE SET plan_version_id=EXCLUDED.plan_version_id,status='active',changed_at=clock_timestamp()`, [state.id, versionId]);
        await audit(client, user, 'subscription.changed', 'organization', state.id,
          { before: currentPlan(state), after: { plan_version_id: versionId, display_name: target.display_name, version_number: target.version_number, status: 'active' },
            demonstration: true, source: 'customer_billing', outcome: 'succeeded', used: state.used_count,
            explanation: `${user.name} confirmed a demonstration ${change.kind.toLowerCase()} to ${target.display_name} v${target.version_number}; no payment was collected.` }, state.id);
      }
      const after = await organizationState(client, state.id, clock);
      return { changed: change.changed, current: currentPlan(after), usage: usageSnapshot(after), access: decisions(after),
        message: change.changed ? `Your demonstration subscription is now ${target.display_name} v${target.version_number}. No payment was collected. Monthly usage was preserved.` : change.explanation };
    });
    response.json(result);
  });
  const errors: ErrorRequestHandler = (error, _request, response, next) => {
    if (error instanceof InputError) { response.status(error.status).json({ error: error.message }); return; }
    next(error);
  };
  router.use(errors);
  return router;
}
