import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { provisionManager } from '../server/accounts.js';
import { prepareDatabase } from '../scripts/db.mjs';
import { temporaryDatabase } from './helpers/postgres';

let fixture: Awaited<ReturnType<typeof temporaryDatabase>>;
let app: ReturnType<typeof createApp>;
let manager: ReturnType<typeof request.agent>;
let managerToken: string;
let sequence = 0;
let versions: Record<string, number>;
const password = 'Checkpoint five test password!';

beforeAll(async () => {
  fixture = await temporaryDatabase();
  await prepareDatabase(fixture.url);
  await provisionManager(fixture.pool, 'History Manager', 'cp5.manager@example.test', password);
  app = createApp(fixture.pool);
  manager = request.agent(app);
  const session = await manager.get('/api/auth/session');
  const login = await manager.post('/api/auth/login').set('X-CSRF-Token', session.body.csrfToken).send({ email: 'cp5.manager@example.test', password });
  expect(login.status).toBe(200);
  managerToken = login.body.csrfToken;
  versions = Object.fromEntries((await fixture.pool.query(`SELECT p.seed_key,v.id FROM plans p JOIN plan_versions v ON v.plan_id=p.id
    WHERE p.seed_key IS NOT NULL AND v.status='published'`)).rows.map((row) => [row.seed_key, row.id]));
}, 30000);
afterAll(async () => { await fixture?.cleanup(); }, 30000);

async function account() {
  const number = ++sequence;
  const agent = request.agent(app);
  const session = await agent.get('/api/auth/session');
  const registered = await agent.post('/api/auth/register').set('X-CSRF-Token', session.body.csrfToken)
    .send({ name: `Billing Customer ${number}`, email: `billing.${number}@example.test`, organizationName: `Billing organization ${number}`, password });
  expect(registered.status).toBe(201);
  const reportId = (await fixture.pool.query('SELECT id FROM demo_reports WHERE organization_id=$1', [registered.body.user.organization_id])).rows[0].id as number;
  return { agent, token: registered.body.csrfToken as string, org: registered.body.user.organization_id as number, user: registered.body.user.id as number,
    cookie: registered.headers['set-cookie'][0].split(';')[0], reportId };
}
type Customer = Awaited<ReturnType<typeof account>>;
function post(subject: Customer, path: string, body: object) { return subject.agent.post(path).set('X-CSRF-Token', subject.token).send(body); }
async function change(subject: Customer, versionId: number) {
  const preview = await post(subject, '/api/billing/preview', { versionId });
  expect(preview.status).toBe(200);
  return post(subject, '/api/billing/change', { versionId, confirmationToken: preview.body.confirmationToken, confirmed: true });
}
function exportCsv(subject: Customer, requestKey = `cp5-export-${++sequence}`) {
  return post(subject, `/api/organizations/${subject.org}/exports`, { reportId: subject.reportId, requestKey });
}
async function auditCount(subject: Customer) {
  return Number((await fixture.pool.query("SELECT count(*) FROM audit_logs WHERE organization_id=$1 AND action='subscription.changed'", [subject.org])).rows[0].count);
}

describe('checkpoint 5 customer demonstration billing', () => {
  it('shows the assigned fixed version and only active published catalog choices', async () => {
    const subject = await account();
    const result = await subject.agent.get('/api/billing');
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ organization: { id: subject.org }, current: { display_name: 'Free', version_id: versions.free, status: 'active' }, usage: { used: 0, limit: 0 } });
    expect(result.body.plans.map((plan: { seed_key: string }) => plan.seed_key)).toEqual(['free', 'pro', 'team']);
    expect(result.text).not.toContain('password');
  });

  it('previews access and allowance without changing the subscription or writing activity', async () => {
    const subject = await account();
    const preview = await post(subject, '/api/billing/preview', { versionId: versions.pro });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ changed: true, kind: 'Upgrade', target: { display_name: 'Pro' }, usage: { used: 0, remaining: 10 }, access: { export: { allowed: true } } });
    expect((await subject.agent.get('/api/billing')).body.current.version_id).toBe(versions.free);
    expect(await auditCount(subject)).toBe(0);
    expect((await post(subject, '/api/billing/change', { versionId: versions.pro })).status).toBe(400);
    expect((await post(subject, '/api/billing/change', { versionId: versions.pro, confirmationToken: preview.body.confirmationToken, confirmed: false })).status).toBe(400);
  });

  it('connects upgrade, feature access, CSV export, preserved usage, downgrade, and searchable audit history', async () => {
    const subject = await account();
    expect((await exportCsv(subject)).status).toBe(403);
    expect((await change(subject, versions.pro)).status).toBe(200);
    const reports = await subject.agent.get(`/api/organizations/${subject.org}/reports`);
    expect(reports.body.exportAccess.allowed).toBe(true);
    const exported = await exportCsv(subject);
    expect(exported.status).toBe(201);
    expect(exported.body.usage).toMatchObject({ used: 1, remaining: 9 });
    expect((await change(subject, versions.team)).body.usage).toMatchObject({ used: 1, limit: 100, remaining: 99 });
    expect((await change(subject, versions.pro)).body.usage).toMatchObject({ used: 1, limit: 10, remaining: 9 });
    const preview = await post(subject, '/api/billing/preview', { versionId: versions.free });
    expect(preview.body).toMatchObject({ kind: 'Return to Free', usage: { used: 1, limit: 0, remaining: 0 }, access: { export: { allowed: false } } });
    expect((await change(subject, versions.free)).body.usage.used).toBe(1);
    expect((await exportCsv(subject)).status).toBe(403);
    expect((await subject.agent.get(`/api/organizations/${subject.org}/exports/${exported.body.export.id}`)).status).toBe(200);
    const history = await manager.get('/api/events').query({ organizationId: subject.org });
    expect(history.status).toBe(200);
    expect(history.body.events.some((entry: { action: string; outcome: string }) => entry.action === 'export.generated' && entry.outcome === 'allowed')).toBe(true);
    expect(history.body.events.filter((entry: { action: string }) => entry.action === 'subscription.changed')).toHaveLength(4);
    const audit = history.body.events.find((entry: { action: string }) => entry.action === 'subscription.changed');
    expect(audit).toMatchObject({ actor_user_id: subject.user, target_type: 'organization', target_id: subject.org, outcome: 'succeeded', details: { demonstration: true, source: 'customer_billing', used: 1 } });
    expect(audit.created_at).toBeTruthy();
  });

  it('rejects cross-organization/role injection, unauthenticated access, and missing CSRF', async () => {
    const subject = await account();
    const other = await account();
    for (const path of ['/api/billing', '/api/events', '/api/dashboard']) expect((await request(app).get(path)).status).toBe(401);
    expect((await subject.agent.get('/api/events')).status).toBe(403);
    expect((await manager.get('/api/billing')).status).toBe(403);
    expect((await subject.agent.get('/api/billing').query({ organizationId: other.org })).body.organization.id).toBe(subject.org);
    expect((await subject.agent.post('/api/billing/preview').send({ versionId: versions.pro })).status).toBe(403);
    expect((await subject.agent.post('/api/billing/change').send({ versionId: versions.pro })).status).toBe(403);
    for (const extra of [{ organizationId: other.org }, { organization_id: other.org }, { role: 'product_manager' }, { status: 'active' }]) {
      expect((await post(subject, '/api/billing/preview', { versionId: versions.pro, ...extra })).status).toBe(400);
    }
    const preview = await post(subject, '/api/billing/preview', { versionId: versions.pro });
    expect((await post(subject, '/api/billing/change', { versionId: versions.pro, confirmationToken: preview.body.confirmationToken, confirmed: true, organizationId: other.org })).status).toBe(400);
    expect((await post(other, '/api/billing/change', { versionId: versions.pro, confirmationToken: preview.body.confirmationToken, confirmed: true })).status).toBe(409);
    expect((await other.agent.get('/api/billing')).body.current.version_id).toBe(versions.free);
  });

  it('invalidates stale previews and permits only one simultaneous confirmation', async () => {
    const subject = await account();
    const preview = await post(subject, '/api/billing/preview', { versionId: versions.pro });
    expect((await change(subject, versions.team)).status).toBe(200);
    const body = { versionId: versions.pro, confirmationToken: preview.body.confirmationToken, confirmed: true };
    expect((await post(subject, '/api/billing/change', body)).status).toBe(409);
    expect((await subject.agent.get('/api/billing')).body.current.version_id).toBe(versions.team);
    const fresh = await post(subject, '/api/billing/preview', { versionId: versions.pro });
    const confirmed = { ...body, confirmationToken: fresh.body.confirmationToken };
    const results = await Promise.all([post(subject, '/api/billing/change', confirmed), post(subject, '/api/billing/change', confirmed)]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(await auditCount(subject)).toBe(2);
  });

  it('treats an already-active version as a no-op and can reactivate a paused subscription', async () => {
    const subject = await account();
    expect((await change(subject, versions.free)).body.changed).toBe(false);
    expect(await auditCount(subject)).toBe(0);
    await fixture.pool.query("UPDATE subscriptions SET status='paused',changed_at=clock_timestamp() WHERE organization_id=$1", [subject.org]);
    expect((await post(subject, '/api/billing/preview', { versionId: versions.free })).body.kind).toBe('Reactivate plan');
    expect((await change(subject, versions.free)).body.current.status).toBe('active');
    expect(await auditCount(subject)).toBe(1);
  });

  it('rejects draft, archived, superseded, and nonexistent choices and retains existing version terms', async () => {
    const subject = await account();
    const featureIds = (await fixture.pool.query('SELECT id FROM features WHERE is_builtin')).rows.map((row) => row.id);
    const created = await manager.post('/api/manager/plans').set('X-CSRF-Token', managerToken).send({ name: 'Billing version test', description: '', monthly_price_cents: 2900, export_limit: 7, featureIds });
    expect(created.status).toBe(201);
    const { planId, versionId } = created.body;
    expect((await post(subject, '/api/billing/preview', { versionId })).status).toBe(409);
    expect((await manager.post(`/api/manager/plans/${planId}/versions/${versionId}/publish`).set('X-CSRF-Token', managerToken).send({ revision: 1 })).status).toBe(200);
    expect((await change(subject, versionId)).status).toBe(200);
    const draft = await manager.post(`/api/manager/plans/${planId}/drafts`).set('X-CSRF-Token', managerToken).send({});
    expect(draft.status).toBe(201);
    expect((await manager.post(`/api/manager/plans/${planId}/versions/${draft.body.versionId}/publish`).set('X-CSRF-Token', managerToken).send({ revision: 1 })).status).toBe(200);
    const data = (await subject.agent.get('/api/billing')).body;
    expect(data.current.version_id).toBe(versionId);
    expect(data.plans.find((plan: { plan_id: number }) => plan.plan_id === planId).id).toBe(draft.body.versionId);
    expect((await post(subject, '/api/billing/preview', { versionId })).status).toBe(409);
    const preview = await post(subject, '/api/billing/preview', { versionId: draft.body.versionId });
    expect(preview.status).toBe(200);
    expect((await manager.post(`/api/manager/plans/${planId}/archive`).set('X-CSRF-Token', managerToken).send({ archived: true })).status).toBe(200);
    expect((await post(subject, '/api/billing/change', { versionId: draft.body.versionId, confirmationToken: preview.body.confirmationToken, confirmed: true })).status).toBe(409);
    expect((await post(subject, '/api/billing/preview', { versionId: 2147483647 })).status).toBe(409);
    expect((await subject.agent.get('/api/billing')).body.current.version_id).toBe(versionId);
  });

  it('serializes a plan change with exports without resetting consumption', async () => {
    const subject = await account();
    await change(subject, versions.pro);
    const first = await exportCsv(subject);
    expect(first.status).toBe(201);
    const preview = await post(subject, '/api/billing/preview', { versionId: versions.free });
    const [changed, exported] = await Promise.all([
      post(subject, '/api/billing/change', { versionId: versions.free, confirmationToken: preview.body.confirmationToken, confirmed: true }), exportCsv(subject),
    ]);
    expect(changed.status).toBe(200);
    expect([201, 403]).toContain(exported.status);
    expect((await subject.agent.get('/api/billing')).body.usage.used).toBe(exported.status === 201 ? 2 : 1);
    expect((await exportCsv(subject)).status).toBe(403);
  });

  it('rolls back a plan change when writing its audit entry fails', async () => {
    const subject = await account();
    await fixture.pool.query(`CREATE FUNCTION reject_cp5_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.organization_id=${subject.org} AND NEW.action='subscription.changed' THEN RAISE EXCEPTION 'Forced test failure'; END IF; RETURN NEW; END; $$;
      CREATE TRIGGER reject_cp5_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_cp5_audit()`);
    try {
      expect((await change(subject, versions.pro)).status).toBe(500);
      expect((await subject.agent.get('/api/billing')).body.current.version_id).toBe(versions.free);
      expect(await auditCount(subject)).toBe(0);
    } finally { await fixture.pool.query('DROP TRIGGER reject_cp5_audit ON audit_logs; DROP FUNCTION reject_cp5_audit()'); }
  });
});

describe('checkpoint 5 real application event history and dashboards', () => {
  it('filters by organization, action, outcome, UTC dates, and literal search text', async () => {
    const subject = await account();
    for (const [action, outcome, instant, explanation] of [
      ['access.checked', 'allowed', '2026-01-01T23:59:59.999Z', 'boundary before'],
      ['export.denied', 'denied', '2026-01-02T00:00:00.000Z', 'needle_% exact'],
      ['export.denied', 'denied', '2026-01-02T23:59:59.999Z', 'needle-other'],
      ['export.denied', 'denied', '2026-01-03T00:00:00.000Z', 'boundary after'],
    ]) await fixture.pool.query(`INSERT INTO audit_logs(actor_user_id,organization_id,action,target_type,target_id,details,created_at)
      VALUES ($1,$2,$3,'organization',$2,$4::jsonb,$5)`, [subject.user, subject.org, action, JSON.stringify({ outcome, explanation }), instant]);
    const filtered = await manager.get('/api/events').query({ organizationId: subject.org, action: 'export.denied', outcome: 'denied', from: '2026-01-02', to: '2026-01-02' });
    expect(filtered.status).toBe(200);
    expect(filtered.body.total).toBe(2);
    expect(filtered.body.events.every((entry: { organization_id: number; outcome: string }) => entry.organization_id === subject.org && entry.outcome === 'denied')).toBe(true);
    const literal = await manager.get('/api/events').query({ organizationId: subject.org, q: 'needle_%' });
    expect(literal.body.total).toBe(1);
    expect(literal.body.events[0].details.explanation).toBe('needle_% exact');
    expect((await manager.get('/api/events').query({ organizationId: subject.org, outcome: 'allowed' })).body.total).toBe(1);
    expect((await manager.get('/api/events').query({ organizationId: subject.org, q: "' OR true --" })).body.total).toBe(0);
  });

  it('returns deterministic disjoint pages and handles empty results', async () => {
    const subject = await account();
    await fixture.pool.query(`INSERT INTO audit_logs(organization_id,action,target_type,target_id,created_at)
      SELECT $1,'pagination.test','organization',$1,'2026-02-01T12:00:00Z' FROM generate_series(1,12)`, [subject.org]);
    const ids: string[] = [];
    for (const page of [1, 2, 3]) {
      const result = await manager.get('/api/events').query({ organizationId: subject.org, page, pageSize: 5 });
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ total: 12, page, pageSize: 5 });
      ids.push(...result.body.events.map((entry: { id: string }) => entry.id));
    }
    expect(new Set(ids).size).toBe(12);
    const repeated = await manager.get('/api/events').query({ organizationId: subject.org, pageSize: 5 });
    expect(repeated.body.events.map((entry: { id: string }) => entry.id)).toEqual(ids.slice(0, 5));
    expect((await manager.get('/api/events').query({ organizationId: subject.org, page: 99 })).body.events).toEqual([]);
    expect((await manager.get('/api/events').query({ q: 'no-such-checkpoint-five-event' })).body.total).toBe(0);
  });

  it('keeps UTC end dates inclusive when PostgreSQL uses a timezone crossing daylight saving time', async () => {
    const subject = await account();
    await fixture.pool.query(`INSERT INTO audit_logs(organization_id,action,target_type,target_id,created_at)
      VALUES ($1,'date.boundary','organization',$1,'2026-03-08T23:59:59.999Z'),
      ($1,'date.boundary','organization',$1,'2026-03-09T00:00:00.000Z')`, [subject.org]);
    const client = await fixture.pool.connect();
    try {
      await client.query("SET TIME ZONE 'America/Denver'");
      const browser = request.agent(createApp({ query: (sql, values) => client.query(sql, values) }));
      const session = await browser.get('/api/auth/session');
      expect((await browser.post('/api/auth/login').set('X-CSRF-Token', session.body.csrfToken).send({ email: 'cp5.manager@example.test', password })).status).toBe(200);
      const result = await browser.get('/api/events').query({ organizationId: subject.org, from: '2026-03-08', to: '2026-03-08' });
      expect(result.status).toBe(200);
      expect(result.body.total).toBe(1);
      expect(new Date(result.body.events[0].created_at).toISOString()).toBe('2026-03-08T23:59:59.999Z');
    } finally { await client.query('RESET TIME ZONE'); client.release(); }
  });

  it('does not duplicate audited exports and includes legacy usage and configuration records', async () => {
    const subject = await account();
    await change(subject, versions.pro);
    const exported = await exportCsv(subject);
    const query = { organizationId: subject.org, action: 'export.generated' };
    const before = await manager.get('/api/events').query(query);
    expect(before.body.total).toBe(1);
    expect(before.body.events[0].source).toBe('audit');
    await fixture.pool.query("DELETE FROM audit_logs WHERE organization_id=$1 AND action='export.generated'", [subject.org]);
    const legacy = await manager.get('/api/events').query(query);
    expect(legacy.body.total).toBe(1);
    expect(legacy.body.events[0]).toMatchObject({ source: 'usage', outcome: 'allowed', actor_user_id: subject.user, target_id: subject.reportId, details: { export_id: exported.body.export.id } });
    await fixture.pool.query("INSERT INTO audit_logs(action,target_type,target_id) VALUES ('legacy.configuration','plan',1)");
    const oldConfiguration = await manager.get('/api/events').query({ action: 'legacy.configuration', outcome: 'succeeded' });
    expect(oldConfiguration.body.total).toBe(1);
    expect(oldConfiguration.body.events[0]).toMatchObject({ organization_id: null, outcome: 'succeeded', actor: 'System' });
  });

  it('rejects malformed filters and dates with helpful errors', async () => {
    for (const query of [{ outcome: 'failed' }, { from: '2026-02-30' }, { from: '0000-01-01' }, { to: '0000-12-31' }, { to: 'yesterday' }, { from: '2026-02-02', to: '2026-02-01' },
      { organizationId: '0' }, { page: '-1' }, { pageSize: '51' }, { page: '100001' }, { q: 'a'.repeat(101) }, { action: ['one', 'two'] }]) {
      const result = await manager.get('/api/events').query(query);
      expect(result.status, JSON.stringify(query)).toBe(400);
      expect(result.body.error).toBeTruthy();
    }
  });

  it('shows current customer subscription and usage with only that organization’s recent activity', async () => {
    const subject = await account();
    const stranger = await account();
    await change(subject, versions.pro);
    await exportCsv(subject);
    await change(stranger, versions.team);
    const customer = await subject.agent.get('/api/dashboard');
    expect(customer.status).toBe(200);
    expect(customer.body.usage).toMatchObject({ organization_id: subject.org, plan_name: 'Pro', used: 1, remaining: 9 });
    expect(customer.body.access.export).toMatchObject({ allowed: true, remaining: 9 });
    expect(customer.body.activity.length).toBeGreaterThan(0);
    expect(customer.body.activity.every((entry: { organization_id: number }) => entry.organization_id === subject.org)).toBe(true);
    const overview = await manager.get('/api/dashboard');
    expect(overview.status).toBe(200);
    expect(overview.body.summary.organizations).toBeGreaterThan(3);
    expect(overview.body.activity.some((entry: { organization_id: number }) => entry.organization_id === stranger.org)).toBe(true);
  });

  it('populates dashboard charts from actual subscriptions and customer registrations in UTC', async () => {
    const subject = await account();
    const older = await account();
    const before = (await manager.get('/api/dashboard')).body;
    expect((await change(subject, versions.pro)).status).toBe(200);
    const after = (await manager.get('/api/dashboard')).body;
    const count = (data: typeof before, name: string) => data.plans.find((plan: { name: string }) => plan.name === name).organizations;
    expect(count(after, 'Pro')).toBe(count(before, 'Pro') + 1);
    expect(count(after, 'Free')).toBe(count(before, 'Free') - 1);
    await fixture.pool.query("UPDATE users SET created_at='2026-02-15T00:00:00Z' WHERE id=$1", [subject.user]);
    await fixture.pool.query("UPDATE users SET created_at='2026-02-14T23:59:59.999Z' WHERE id=$1", [older.user]);
    const shifted = request.agent(createApp(fixture.pool, undefined, { clock: () => new Date('2026-03-01T00:30:00+14:00') }));
    const session = await shifted.get('/api/auth/session');
    expect((await shifted.post('/api/auth/login').set('X-CSRF-Token', session.body.csrfToken).send({ email: 'cp5.manager@example.test', password })).status).toBe(200);
    const chart = (await shifted.get('/api/dashboard')).body.signups;
    expect(chart).toHaveLength(14);
    expect(chart[0]).toEqual({ date: '2026-02-15', customers: 1 });
    expect(chart[13].date).toBe('2026-02-28');
    expect(chart.reduce((total: number, point: { customers: number }) => total + point.customers, 0)).toBe(1);
  });

  it('preserves customer plan changes and searchable activity across startup migrations and application restart', async () => {
    const subject = await account();
    await change(subject, versions.pro);
    await exportCsv(subject);
    const cookie = (await fixture.pool.query('SELECT count(*) FROM auth_sessions')).rows[0].count;
    const before = (await manager.get('/api/events').query({ organizationId: subject.org })).body.events;
    await prepareDatabase(fixture.url);
    const restarted = createApp(fixture.pool);
    expect((await fixture.pool.query('SELECT count(*) FROM auth_sessions')).rows[0].count).toBe(cookie);
    expect((await request(restarted).get('/api/billing').set('Cookie', subject.cookie)).body.usage).toMatchObject({ used: 1, plan_name: 'Pro' });
    expect((await manager.get('/api/events').query({ organizationId: subject.org })).body.events).toEqual(before);
  });
});
