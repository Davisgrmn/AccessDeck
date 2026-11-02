import { Router, type ErrorRequestHandler } from 'express';
import type { Database } from './app.js';
import type { authentication, User } from './auth.js';
import { audit, checkRevision, id, includeFeatures, InputError, planInput, text, transaction } from './management-db.js';

export function management(database: Database, auth: ReturnType<typeof authentication>) {
  const router = Router();
  router.use(auth.load, auth.requireUser, auth.requireManager);
  router.use((request, response, next) => ['GET', 'HEAD'].includes(request.method) ? next() : auth.csrf(request, response, next));

  async function lockPlan(client: Database, planId: number) {
    const plan = (await client.query('SELECT * FROM plans WHERE id=$1 FOR UPDATE', [planId])).rows[0];
    if (!plan) throw new InputError('Plan not found.', 404);
    return plan;
  }
  async function lockDraft(client: Database, planId: number, versionId: number, revision: unknown) {
    const version = (await client.query('SELECT * FROM plan_versions WHERE id=$1 AND plan_id=$2 FOR UPDATE', [versionId, planId])).rows[0];
    if (!version) throw new InputError('Plan version not found.', 404);
    if (version.status !== 'draft') throw new InputError('Published versions are fixed. Create a new draft to make changes.', 409);
    checkRevision(version, revision);
    return version;
  }

  router.get('/plans', async (_request, response) => {
    const result = await database.query(`
      SELECT p.*,COALESCE((SELECT jsonb_agg(to_jsonb(v)||jsonb_build_object('features',COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id',f.id,'name',f.name,'key',f.key,'archived_at',f.archived_at) ORDER BY f.name)
        FROM plan_entitlements e JOIN features f ON f.id=e.feature_id WHERE e.plan_version_id=v.id AND e.enabled
      ),'[]'::jsonb)) ORDER BY v.version_number DESC) FROM plan_versions v WHERE v.plan_id=p.id),'[]'::jsonb) AS versions
      FROM plans p ORDER BY p.archived_at NULLS FIRST,p.name,p.id
    `);
    response.json({ plans: result.rows });
  });
  router.get('/plans/:planId/versions/:versionId', async (request, response) => {
    const version = (await database.query(`SELECT v.*,p.archived_at,p.seed_key FROM plan_versions v JOIN plans p ON p.id=v.plan_id WHERE v.id=$1 AND p.id=$2`,
      [id(request.params.versionId), id(request.params.planId)])).rows[0];
    if (!version) throw new InputError('Plan version not found.', 404);
    const features = await database.query(`SELECT f.*,COALESCE(e.enabled,false) AS enabled FROM features f
      LEFT JOIN plan_entitlements e ON e.feature_id=f.id AND e.plan_version_id=$1 ORDER BY f.name,f.id`, [version.id]);
    response.json({ version, features: features.rows });
  });
  router.post('/plans', async (request, response) => {
    const input = planInput(request.body ?? {});
    const result = await transaction(database, async (client) => {
      const plan = (await client.query('INSERT INTO plans(name,description) VALUES ($1,$2) RETURNING id', [input.name, input.description])).rows[0];
      const version = (await client.query(`INSERT INTO plan_versions(plan_id,version_number,status,display_name,description,monthly_price_cents,export_limit)
        VALUES ($1,1,'draft',$2,$3,$4,$5) RETURNING id`, [plan.id, input.name, input.description, input.price, input.quota])).rows[0];
      await includeFeatures(client, Number(version.id), input.featureIds);
      await audit(client, response.locals.user, 'plan.draft_created', 'plan', Number(plan.id), { name: input.name, version: 1 });
      return { planId: plan.id, versionId: version.id };
    });
    response.status(201).json(result);
  });
  router.post('/plans/:planId/drafts', async (request, response) => {
    const planId = id(request.params.planId);
    const result = await transaction(database, async (client) => {
      const plan = await lockPlan(client, planId);
      if (plan.archived_at) throw new InputError('Restore this plan before creating a draft.', 409);
      const existing = (await client.query("SELECT id FROM plan_versions WHERE plan_id=$1 AND status='draft'", [planId])).rows[0];
      if (existing) throw new InputError('This plan already has a draft. Open that draft to edit it.', 409);
      const baseId = request.body?.baseVersionId ? id(request.body.baseVersionId) : null;
      const base = (await client.query(`SELECT * FROM plan_versions WHERE plan_id=$1 AND status='published' AND ($2::integer IS NULL OR id=$2) ORDER BY version_number DESC LIMIT 1`, [planId, baseId])).rows[0];
      if (!base) throw new InputError('Choose a published version to copy.', 404);
      const version = (await client.query(`INSERT INTO plan_versions(plan_id,version_number,status,display_name,description,monthly_price_cents,export_limit)
        SELECT $1,MAX(version_number)+1,'draft',$2,$3,$4,$5 FROM plan_versions WHERE plan_id=$1 RETURNING id`,
      [planId, base.display_name, base.description, base.monthly_price_cents, base.export_limit])).rows[0];
      await client.query(`INSERT INTO plan_entitlements(plan_version_id,feature_id,enabled)
        SELECT $1,e.feature_id,true FROM plan_entitlements e JOIN features f ON f.id=e.feature_id
        WHERE e.plan_version_id=$2 AND e.enabled AND f.archived_at IS NULL`, [version.id, base.id]);
      await audit(client, response.locals.user, 'plan.draft_created', 'plan', planId, { sourceVersion: base.version_number });
      return { planId, versionId: version.id };
    });
    response.status(201).json(result);
  });
  router.put('/plans/:planId/versions/:versionId', async (request, response) => {
    const planId = id(request.params.planId);
    const versionId = id(request.params.versionId);
    const input = planInput(request.body ?? {});
    const result = await transaction(database, async (client) => {
      const plan = await lockPlan(client, planId);
      if (plan.archived_at) throw new InputError('Restore this plan before editing it.', 409);
      await lockDraft(client, planId, versionId, request.body.revision);
      const version = (await client.query(`UPDATE plan_versions SET display_name=$1,description=$2,monthly_price_cents=$3,export_limit=$4,revision=revision+1 WHERE id=$5 RETURNING *`,
        [input.name, input.description, input.price, input.quota, versionId])).rows[0];
      await includeFeatures(client, versionId, input.featureIds);
      const published = await client.query("SELECT id FROM plan_versions WHERE plan_id=$1 AND status='published'", [planId]);
      if (!published.rows.length) await client.query('UPDATE plans SET name=$1,description=$2 WHERE id=$3', [input.name, input.description, planId]);
      await audit(client, response.locals.user, 'plan.draft_updated', 'plan', planId, { version: version.version_number, name: input.name });
      return { version };
    });
    response.json(result);
  });
  router.post('/plans/:planId/versions/:versionId/publish', async (request, response) => {
    const planId = id(request.params.planId);
    const versionId = id(request.params.versionId);
    await transaction(database, async (client) => {
      const plan = await lockPlan(client, planId);
      if (plan.archived_at) throw new InputError('Restore this plan before publishing.', 409);
      const version = await lockDraft(client, planId, versionId, request.body?.revision);
      const archived = await client.query(`SELECT f.id,f.archived_at FROM plan_entitlements e JOIN features f ON f.id=e.feature_id
        WHERE e.plan_version_id=$1 AND e.enabled FOR SHARE OF f`, [versionId]);
      if (archived.rows.some((feature) => feature.archived_at)) throw new InputError('Remove archived features before publishing.', 409);
      await client.query('UPDATE plans SET name=$1,description=$2 WHERE id=$3', [version.display_name, version.description, planId]);
      await client.query("UPDATE plan_versions SET status='published',revision=revision+1 WHERE id=$1", [versionId]);
      await audit(client, response.locals.user, 'plan.published', 'plan', planId,
        { version: version.version_number, name: version.display_name, monthly_price_cents: version.monthly_price_cents, export_limit: version.export_limit });
    });
    response.json({ published: true });
  });
  router.delete('/plans/:planId/versions/:versionId', async (request, response) => {
    const planId = id(request.params.planId);
    const versionId = id(request.params.versionId);
    await transaction(database, async (client) => {
      await lockPlan(client, planId);
      await lockDraft(client, planId, versionId, request.body?.revision);
      await client.query('DELETE FROM plan_entitlements WHERE plan_version_id=$1', [versionId]);
      await client.query('DELETE FROM plan_versions WHERE id=$1', [versionId]);
      const remaining = await client.query('SELECT id FROM plan_versions WHERE plan_id=$1', [planId]);
      if (!remaining.rows.length) await client.query('DELETE FROM plans WHERE id=$1', [planId]);
      await audit(client, response.locals.user, 'plan.draft_deleted', 'plan', planId, { versionId });
    });
    response.sendStatus(204);
  });
  router.delete('/plans/:planId', async (request, response) => {
    const planId = id(request.params.planId);
    await transaction(database, async (client) => {
      const plan = await lockPlan(client, planId);
      if (plan.seed_key || (await client.query("SELECT id FROM plan_versions WHERE plan_id=$1 AND status='published'", [planId])).rows.length) {
        throw new InputError('Published plans must be archived to preserve their history.', 409);
      }
      await client.query('DELETE FROM plan_entitlements WHERE plan_version_id IN (SELECT id FROM plan_versions WHERE plan_id=$1)', [planId]);
      await client.query('DELETE FROM plan_versions WHERE plan_id=$1', [planId]);
      await client.query('DELETE FROM plans WHERE id=$1', [planId]);
      await audit(client, response.locals.user, 'plan.deleted', 'plan', planId, { name: plan.name });
    });
    response.sendStatus(204);
  });
  router.post('/plans/:planId/archive', async (request, response) => {
    const planId = id(request.params.planId);
    if (typeof request.body?.archived !== 'boolean') throw new InputError('Choose whether to archive or restore the plan.');
    await transaction(database, async (client) => {
      const plan = await lockPlan(client, planId);
      if (plan.seed_key === 'free' && request.body.archived) throw new InputError('The default registration plan must remain available.', 409);
      await client.query('UPDATE plans SET archived_at=CASE WHEN $1 THEN now() ELSE NULL END WHERE id=$2', [request.body.archived, planId]);
      await audit(client, response.locals.user, request.body.archived ? 'plan.archived' : 'plan.restored', 'plan', planId, { name: plan.name });
    });
    response.json({ updated: true });
  });

  router.get('/features', async (_request, response) => {
    const result = await database.query(`SELECT f.*,(SELECT count(*)::integer FROM plan_entitlements e WHERE e.feature_id=f.id) AS "references",
      (SELECT count(*)::integer FROM plan_entitlements e JOIN plan_versions v ON v.id=e.plan_version_id WHERE e.feature_id=f.id AND v.status='published') AS published_references
      FROM features f ORDER BY f.archived_at NULLS FIRST,f.name,f.id`);
    response.json({ features: result.rows });
  });
  function featureInput(body: Record<string, unknown>) {
    const key = text(body.key, 'Feature key', 64);
    if (!/^[a-z][a-z0-9_]*$/.test(key)) throw new InputError('Feature keys must start with a lowercase letter and contain lowercase letters, digits, or underscores.');
    return { key, name: text(body.name, 'Feature name', 80), description: text(body.description ?? '', 'Description', 1000, true) };
  }
  router.post('/features', async (request, response) => {
    const input = featureInput(request.body ?? {});
    const result = await transaction(database, async (client) => {
      const feature = (await client.query('INSERT INTO features(key,name,description) VALUES ($1,$2,$3) RETURNING *', [input.key, input.name, input.description])).rows[0];
      await audit(client, response.locals.user, 'feature.created', 'feature', Number(feature.id), { key: input.key, name: input.name });
      return feature;
    });
    response.status(201).json({ feature: result });
  });
  async function lockFeature(client: Database, featureId: number, revision: unknown) {
    const row = (await client.query('SELECT * FROM features WHERE id=$1 FOR UPDATE', [featureId])).rows[0];
    if (!row) throw new InputError('Feature not found.', 404);
    checkRevision(row, revision);
    return row;
  }
  router.put('/features/:featureId', async (request, response) => {
    const featureId = id(request.params.featureId);
    const input = featureInput(request.body ?? {});
    const result = await transaction(database, async (client) => {
      const feature = await lockFeature(client, featureId, request.body.revision);
      const references = await client.query('SELECT feature_id FROM plan_entitlements WHERE feature_id=$1 LIMIT 1', [featureId]);
      if (input.key !== feature.key && (feature.is_builtin || references.rows.length)) throw new InputError('Referenced and built-in feature keys are fixed. You can edit the name and description.', 409);
      const updated = (await client.query('UPDATE features SET key=$1,name=$2,description=$3,revision=revision+1 WHERE id=$4 RETURNING *', [input.key, input.name, input.description, featureId])).rows[0];
      await audit(client, response.locals.user, 'feature.updated', 'feature', featureId, { key: input.key, name: input.name });
      return updated;
    });
    response.json({ feature: result });
  });
  router.delete('/features/:featureId', async (request, response) => {
    const featureId = id(request.params.featureId);
    await transaction(database, async (client) => {
      const feature = await lockFeature(client, featureId, request.body?.revision);
      if (feature.is_builtin || (await client.query('SELECT feature_id FROM plan_entitlements WHERE feature_id=$1 LIMIT 1', [featureId])).rows.length) {
        throw new InputError('Referenced or built-in features must be archived instead of deleted.', 409);
      }
      await client.query('DELETE FROM features WHERE id=$1', [featureId]);
      await audit(client, response.locals.user, 'feature.deleted', 'feature', featureId, { key: feature.key });
    });
    response.sendStatus(204);
  });
  router.post('/features/:featureId/archive', async (request, response) => {
    const featureId = id(request.params.featureId);
    if (typeof request.body?.archived !== 'boolean') throw new InputError('Choose whether to archive or restore the feature.');
    await transaction(database, async (client) => {
      await lockFeature(client, featureId, request.body.revision);
      await client.query('UPDATE features SET archived_at=CASE WHEN $1 THEN now() ELSE NULL END,revision=revision+1 WHERE id=$2', [request.body.archived, featureId]);
      await audit(client, response.locals.user, request.body.archived ? 'feature.archived' : 'feature.restored', 'feature', featureId, {});
    });
    response.json({ updated: true });
  });

  router.get('/organizations', async (request, response) => {
    const name = request.query.name === undefined ? '' : text(request.query.name, 'Organization name filter', 100, true);
    const planId = request.query.planId ? id(request.query.planId) : null;
    const status = request.query.status || null;
    if (status && (typeof status !== 'string' || !['active', 'paused', 'canceled', 'unassigned'].includes(status))) throw new InputError('Choose a valid subscription status.');
    const page = request.query.page ? id(request.query.page) : 1;
    const pageSize = request.query.pageSize ? id(request.query.pageSize) : 10;
    if (page > 100000 || pageSize > 50) throw new InputError('Page size must be at most 50 and page at most 100000.');
    const result = (await database.query(`WITH filtered AS (
      SELECT o.id,o.name,o.created_at,v.display_name AS plan_name,v.version_number,s.status
      FROM organizations o LEFT JOIN subscriptions s ON s.organization_id=o.id
      LEFT JOIN plan_versions v ON v.id=s.plan_version_id
      WHERE o.name ILIKE $1 AND ($2::integer IS NULL OR v.plan_id=$2)
        AND ($3::text IS NULL OR s.status=$3 OR ($3='unassigned' AND s.id IS NULL))
    ), page_rows AS (SELECT * FROM filtered ORDER BY lower(name),id LIMIT $4 OFFSET $5)
    SELECT (SELECT count(*)::integer FROM filtered) AS total,COALESCE((SELECT jsonb_agg(to_jsonb(page_rows) ORDER BY lower(page_rows.name),page_rows.id) FROM page_rows),'[]'::jsonb) AS organizations`,
    ['%' + name.replace(/[\\%_]/g, '\\$&') + '%', planId, status, pageSize, (page - 1) * pageSize])).rows[0];
    const plans = await database.query('SELECT id,name,archived_at FROM plans ORDER BY name,id');
    response.json({ organizations: result.organizations, total: result.total, page, pageSize, plans: plans.rows });
  });
  router.get('/assignable-versions', async (_request, response) => {
    const versions = await database.query(`SELECT v.id,v.plan_id,v.display_name,v.version_number,v.monthly_price_cents,v.export_limit
      FROM plan_versions v JOIN plans p ON p.id=v.plan_id WHERE v.status='published' AND p.archived_at IS NULL ORDER BY p.name,v.version_number DESC`);
    response.json({ versions: versions.rows });
  });
  router.put('/organizations/:organizationId', async (request, response) => {
    const organizationId = id(request.params.organizationId);
    const name = text(request.body?.name, 'Organization name', 100);
    await transaction(database, async (client) => {
      const existing = (await client.query('SELECT name FROM organizations WHERE id=$1 FOR UPDATE', [organizationId])).rows[0];
      if (!existing) throw new InputError('Organization not found.', 404);
      if (existing.name === name) return;
      await client.query('UPDATE organizations SET name=$1 WHERE id=$2', [name, organizationId]);
      await audit(client, response.locals.user, 'organization.updated', 'organization', organizationId, { before: existing.name, after: name }, organizationId);
    });
    response.json({ updated: true });
  });
  router.post('/organizations/:organizationId/subscription', async (request, response) => {
    const organizationId = id(request.params.organizationId);
    const versionId = id(request.body?.versionId);
    const status = request.body?.status;
    if (!['active', 'paused', 'canceled'].includes(status)) throw new InputError('Choose an active, paused, or canceled subscription status.');
    await transaction(database, async (client) => {
      const organization = (await client.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [organizationId])).rows[0];
      if (!organization) throw new InputError('Organization not found.', 404);
      const version = (await client.query(`SELECT v.* FROM plan_versions v JOIN plans p ON p.id=v.plan_id
        WHERE v.id=$1 AND v.status='published' AND p.archived_at IS NULL FOR SHARE OF p,v`, [versionId])).rows[0];
      if (!version) throw new InputError('Choose a published version of an active plan.', 409);
      const before = (await client.query(`SELECT s.plan_version_id,s.status,v.display_name,v.version_number FROM subscriptions s
        JOIN plan_versions v ON v.id=s.plan_version_id WHERE s.organization_id=$1`, [organizationId])).rows[0] ?? null;
      if (before?.plan_version_id === versionId && before.status === status) return;
      await client.query(`INSERT INTO subscriptions(organization_id,plan_version_id,status) VALUES ($1,$2,$3)
        ON CONFLICT (organization_id) DO UPDATE SET plan_version_id=EXCLUDED.plan_version_id,status=EXCLUDED.status,changed_at=now()`, [organizationId, versionId, status]);
      await audit(client, response.locals.user as User, 'subscription.changed', 'organization', organizationId,
        { before, after: { plan_version_id: versionId, display_name: version.display_name, version_number: version.version_number, status }, demonstration: true }, organizationId);
    });
    response.json({ updated: true });
  });

  const errors: ErrorRequestHandler = (error, _request, response, next) => {
    if (error instanceof InputError) { response.status(error.status).json({ error: error.message }); return; }
    if (error.code === '23505') { response.status(409).json({ error: 'That plan name, feature key, or draft already exists. Choose another value or reload.' }); return; }
    if (['23503', '23514'].includes(error.code)) { response.status(409).json({ error: 'This change conflicts with an existing reference or a published version. Reload and try again.' }); return; }
    next(error);
  };
  router.use(errors);
  return router;
}
