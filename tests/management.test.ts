import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { provisionManager } from '../server/accounts.js';
import { prepareDatabase } from '../scripts/db.mjs';
import { temporaryDatabase } from './helpers/postgres';

let fixture: Awaited<ReturnType<typeof temporaryDatabase>>;
let app: ReturnType<typeof createApp>;
let manager: ReturnType<typeof request.agent>;
let customer: ReturnType<typeof request.agent>;
let csrf: string;
let customerCsrf: string;
let customerOrganization: number;
let viewFeature: number;
let exportFeature: number;
let sequence = 0;

beforeAll(async () => {
  fixture = await temporaryDatabase();
  await prepareDatabase(fixture.url);
  await provisionManager(fixture.pool, 'Management test', 'management@example.test', 'Management test password!');
  app = createApp(fixture.pool);
  manager = request.agent(app);
  const anonymous = await manager.get('/api/auth/session');
  const login = await manager.post('/api/auth/login').set('X-CSRF-Token', anonymous.body.csrfToken).send({ email: 'management@example.test', password: 'Management test password!' });
  expect(login.status).toBe(200);
  csrf = login.body.csrfToken;
  customer = request.agent(app);
  const session = await customer.get('/api/auth/session');
  const registration = await customer.post('/api/auth/register').set('X-CSRF-Token', session.body.csrfToken).send({ name: 'Customer', email: 'managed.customer@example.test', password: 'Customer test password!', organizationName: 'Isolated customer' });
  expect(registration.status).toBe(201);
  customerCsrf = registration.body.csrfToken;
  customerOrganization = registration.body.user.organization_id;
  viewFeature = (await fixture.pool.query("SELECT id FROM features WHERE key='view_reports'")).rows[0].id;
  exportFeature = (await fixture.pool.query("SELECT id FROM features WHERE key='export_csv'")).rows[0].id;
}, 30000);
afterAll(async () => { await fixture?.cleanup(); }, 30000);

function change(method: 'post' | 'put' | 'delete', path: string, body: object = {}, agent = manager, token = csrf) {
  return agent[method](path).set('X-CSRF-Token', token).send(body);
}
function input(name = `Test plan ${++sequence}`, extra: Record<string, unknown> = {}) {
  return { name, description: 'A draft for correctness checks', monthly_price_cents: 1900, export_limit: 10, featureIds: [viewFeature, exportFeature], ...extra };
}
async function newPlan(values = input()) {
  const response = await change('post', '/api/manager/plans', values);
  expect(response.status).toBe(201);
  return { ...response.body, input: values, path: `/api/manager/plans/${response.body.planId}/versions/${response.body.versionId}` };
}

describe('checkpoint 3 plan and feature forms', () => {
  it('creates, edits, validates, and deletes unused feature definitions', async () => {
    const created = await change('post', '/api/manager/features', { key: 'temporary_definition', name: 'Temporary feature', description: 'Original' });
    expect(created.status).toBe(201);
    const feature = created.body.feature;
    const catalog = await manager.get('/api/manager/features');
    expect(catalog.status).toBe(200);
    expect(catalog.body.features.find((row: { id: number }) => row.id === feature.id)).toMatchObject({ references: 0, published_references: 0 });
    const edited = await change('put', `/api/manager/features/${feature.id}`, { key: 'renamed_definition', name: 'Updated feature', description: 'Updated', revision: feature.revision });
    expect(edited.status).toBe(200);
    expect(edited.body.feature).toMatchObject({ name: 'Updated feature', key: 'renamed_definition', revision: 2 });
    const stale = await change('put', `/api/manager/features/${feature.id}`, { key: 'renamed_definition', name: 'Stale', description: '', revision: 1 });
    expect(stale.status).toBe(409);
    expect((await change('post', '/api/manager/features', { key: 'renamed_definition', name: 'Duplicate' })).status).toBe(409);
    expect((await change('post', '/api/manager/features', { key: 'Bad key!', name: 'Invalid' })).status).toBe(400);
    expect((await change('delete', `/api/manager/features/${feature.id}`, { revision: 2 })).status).toBe(204);
    expect((await fixture.pool.query('SELECT id FROM features WHERE id=$1', [feature.id])).rows).toEqual([]);
  });

  it('creates and updates a draft without exposing it in the public catalog, then deletes it', async () => {
    const plan = await newPlan();
    expect((await request(app).get('/api/plans')).body.plans.some((row: { plan_id: number }) => row.plan_id === plan.planId)).toBe(false);
    const changed = await change('put', plan.path, { ...plan.input, name: 'Edited draft', monthly_price_cents: 2550, export_limit: 4, featureIds: [viewFeature], revision: 1 });
    expect(changed.status).toBe(200);
    expect(changed.body.version).toMatchObject({ status: 'draft', display_name: 'Edited draft', monthly_price_cents: 2550, export_limit: 4, revision: 2 });
    expect((await change('put', plan.path, { ...plan.input, revision: 1 })).status).toBe(409);
    const read = await manager.get(plan.path);
    expect(read.body.features.filter((feature: { enabled: boolean }) => feature.enabled).map((feature: { id: number }) => feature.id)).toEqual([viewFeature]);
    expect((await change('delete', plan.path, { revision: 2 })).status).toBe(204);
    expect((await fixture.pool.query('SELECT id FROM plans WHERE id=$1', [plan.planId])).rows).toEqual([]);
    const another = await newPlan();
    expect((await change('delete', `/api/manager/plans/${another.planId}`)).status).toBe(204);
  });

  it('rejects invalid prices, quotas, and feature references and rolls back partial plan creation', async () => {
    for (const invalid of [{ monthly_price_cents: -1 }, { monthly_price_cents: 1.5 }, { export_limit: -1 }, { export_limit: 1.2 }, { featureIds: [viewFeature, viewFeature] }]) {
      expect((await change('post', '/api/manager/plans', input(undefined, invalid))).status).toBe(400);
    }
    const name = 'Rollback invalid feature';
    expect((await change('post', '/api/manager/plans', input(name, { featureIds: [2147483647] }))).status).toBe(400);
    expect((await fixture.pool.query('SELECT id FROM plans WHERE name=$1', [name])).rows).toEqual([]);
  });

  it('publishes a fixed version and protects its price, quota, and entitlements in both API and SQL', async () => {
    const plan = await newPlan();
    expect((await change('post', plan.path + '/publish', { revision: 1 })).status).toBe(200);
    const catalog = (await request(app).get('/api/plans')).body.plans.find((row: { plan_id: number }) => row.plan_id === plan.planId);
    expect(catalog).toMatchObject({ name: plan.input.name, version_number: 1, monthly_price_cents: 1900, export_limit: 10 });
    expect(catalog.features.map((feature: { key: string }) => feature.key).sort()).toEqual(['export_csv', 'view_reports']);
    expect((await change('put', plan.path, { ...plan.input, export_limit: 99, revision: 2 })).status).toBe(409);
    expect((await change('delete', plan.path, { revision: 2 })).status).toBe(409);
    expect((await change('delete', `/api/manager/plans/${plan.planId}`)).status).toBe(409);
    await expect(fixture.pool.query('UPDATE plan_versions SET export_limit=99 WHERE id=$1', [plan.versionId])).rejects.toMatchObject({ code: '23514' });
    await expect(fixture.pool.query('UPDATE plan_entitlements SET enabled=false WHERE plan_version_id=$1', [plan.versionId])).rejects.toMatchObject({ code: '23514' });
    await expect(fixture.pool.query('DELETE FROM plan_entitlements WHERE plan_version_id=$1', [plan.versionId])).rejects.toMatchObject({ code: '23514' });
    await expect(fixture.pool.query('INSERT INTO plan_entitlements(plan_version_id,feature_id) VALUES ($1,$2)', [plan.versionId, viewFeature])).rejects.toMatchObject({ code: '23514' });
  });

  it('serializes concurrent draft creation and publication so one request succeeds', async () => {
    const plan = await newPlan();
    const published = await Promise.all([change('post', plan.path + '/publish', { revision: 1 }), change('post', plan.path + '/publish', { revision: 1 })]);
    expect(published.map((response) => response.status).sort()).toEqual([200, 409]);
    const drafts = await Promise.all([change('post', `/api/manager/plans/${plan.planId}/drafts`), change('post', `/api/manager/plans/${plan.planId}/drafts`)]);
    expect(drafts.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(Number((await fixture.pool.query("SELECT count(*) FROM plan_versions WHERE plan_id=$1 AND status='draft'", [plan.planId])).rows[0].count)).toBe(1);
    const draft = drafts.find((response) => response.status === 201)!;
    expect((await change('delete', `/api/manager/plans/${plan.planId}/versions/${draft.body.versionId}`, { revision: 1 })).status).toBe(204);
    expect((await manager.get('/api/manager/plans')).body.plans.find((row: { id: number }) => row.id === plan.planId).versions).toHaveLength(1);
  });
});

describe('checkpoint 3 subscriptions and historical terms', () => {
  it('keeps assigned v1 terms after publishing v2, and preserves consumed usage during an explicit change', async () => {
    const plan = await newPlan(input('Original historical terms'));
    await change('post', plan.path + '/publish', { revision: 1 });
    const organizationId = (await fixture.pool.query("SELECT id FROM organizations WHERE slug='summit-analytics'")).rows[0].id;
    await fixture.pool.query('UPDATE usage_periods SET used_count=5 WHERE organization_id=$1', [organizationId]);
    expect((await change('post', `/api/manager/organizations/${organizationId}/subscription`, { versionId: plan.versionId, status: 'active' })).status).toBe(200);
    const next = await change('post', `/api/manager/plans/${plan.planId}/drafts`, { baseVersionId: plan.versionId });
    expect(next.status).toBe(201);
    const nextPath = `/api/manager/plans/${plan.planId}/versions/${next.body.versionId}`;
    expect((await change('put', nextPath, { ...plan.input, name: 'Revised historical terms', monthly_price_cents: 3500, export_limit: 2, featureIds: [viewFeature], revision: 1 })).status).toBe(200);
    expect((await change('post', nextPath + '/publish', { revision: 2 })).status).toBe(200);
    const previous = (await manager.get(`/api/organizations/${organizationId}`)).body;
    expect(previous.organization).toMatchObject({ plan_name: 'Original historical terms', version_number: 1, monthly_price_cents: 1900, export_limit: 10, used_count: 5 });
    expect(previous.features.map((feature: { key: string }) => feature.key).sort()).toEqual(['export_csv', 'view_reports']);
    const catalog = (await request(app).get('/api/plans')).body.plans.find((row: { plan_id: number }) => row.plan_id === plan.planId);
    expect(catalog).toMatchObject({ name: 'Revised historical terms', version_number: 2, export_limit: 2 });
    expect((await change('post', `/api/manager/organizations/${organizationId}/subscription`, { versionId: next.body.versionId, status: 'paused' })).status).toBe(200);
    const after = (await manager.get(`/api/organizations/${organizationId}`)).body;
    expect(after.organization).toMatchObject({ version_number: 2, export_limit: 2, used_count: 5, status: 'paused' });
    expect(after.activity[0]).toMatchObject({ action: 'subscription.changed', actor: 'Management test', details: { demonstration: true, after: { version_number: 2, status: 'paused' } } });
    const count = after.activity.length;
    await change('post', `/api/manager/organizations/${organizationId}/subscription`, { versionId: next.body.versionId, status: 'paused' });
    expect((await manager.get(`/api/organizations/${organizationId}`)).body.activity).toHaveLength(count);
    expect((await change('post', `/api/manager/plans/${plan.planId}/archive`, { archived: true })).status).toBe(200);
    expect((await change('post', `/api/manager/organizations/${organizationId}/subscription`, { versionId: next.body.versionId, status: 'active' })).status).toBe(409);
    expect((await manager.get(`/api/organizations/${organizationId}`)).body.organization.plan_version_id).toBe(next.body.versionId);
    expect((await change('post', `/api/manager/plans/${plan.planId}/archive`, { archived: false })).status).toBe(200);
  });

  it('archives referenced features, fixes their keys, and keeps historical entitlements intact', async () => {
    const created = await change('post', '/api/manager/features', { key: 'historical_feature', name: 'Historical feature', description: 'Definition' });
    const feature = created.body.feature;
    const plan = await newPlan(input(undefined, { featureIds: [viewFeature, feature.id] }));
    await change('post', plan.path + '/publish', { revision: 1 });
    expect((await change('put', `/api/manager/features/${feature.id}`, { key: 'changed_key', name: 'Historical feature', description: '', revision: 1 })).status).toBe(409);
    expect((await change('delete', `/api/manager/features/${feature.id}`, { revision: 1 })).status).toBe(409);
    expect((await change('post', `/api/manager/features/${feature.id}/archive`, { revision: 1, archived: true })).status).toBe(200);
    expect((await fixture.pool.query('SELECT enabled FROM plan_entitlements WHERE plan_version_id=$1 AND feature_id=$2', [plan.versionId, feature.id])).rows[0].enabled).toBe(true);
    expect((await change('post', '/api/manager/plans', input(undefined, { featureIds: [feature.id] }))).status).toBe(400);
    const next = await change('post', `/api/manager/plans/${plan.planId}/drafts`);
    expect(next.status).toBe(201);
    expect((await fixture.pool.query('SELECT feature_id FROM plan_entitlements WHERE plan_version_id=$1', [next.body.versionId])).rows.map((row) => row.feature_id)).toEqual([viewFeature]);
    expect((await change('post', `/api/manager/features/${feature.id}/archive`, { revision: 2, archived: false })).status).toBe(200);
  });

  it('refuses draft assignments and retains the default registration plan', async () => {
    const draft = await newPlan();
    expect((await change('post', `/api/manager/organizations/${customerOrganization}/subscription`, { versionId: draft.versionId, status: 'active' })).status).toBe(409);
    const free = (await fixture.pool.query("SELECT id FROM plans WHERE seed_key='free'")).rows[0];
    expect((await change('post', `/api/manager/plans/${free.id}/archive`, { archived: true })).status).toBe(409);
    expect((await change('post', `/api/manager/organizations/${customerOrganization}/subscription`, { versionId: 2147483647, status: 'active' })).status).toBe(409);
    expect((await change('post', `/api/manager/organizations/${customerOrganization}/subscription`, { versionId: draft.versionId, status: 'invalid' })).status).toBe(400);
  });
});

describe('checkpoint 3 customer retrieval and permissions', () => {
  it('filters and paginates on the server with deterministic, disjoint pages', async () => {
    await fixture.pool.query("INSERT INTO organizations(slug,name) SELECT 'search-'||n,'Search Customer '||lpad(n::text,2,'0') FROM generate_series(1,12) n");
    await fixture.pool.query(`INSERT INTO subscriptions(organization_id,plan_version_id,status)
      SELECT o.id,v.id,CASE WHEN o.id%3=0 THEN 'paused' ELSE 'active' END FROM organizations o JOIN plans p ON p.seed_key=CASE WHEN o.id%2=0 THEN 'pro' ELSE 'free' END
      JOIN plan_versions v ON v.plan_id=p.id AND v.version_number=1 WHERE o.slug LIKE 'search-%'`);
    const first = await manager.get('/api/manager/organizations').query({ name: 'sEaRcH CuStOmEr', pageSize: 5, page: 1 });
    const second = await manager.get('/api/manager/organizations').query({ name: 'Search Customer', pageSize: 5, page: 2 });
    const last = await manager.get('/api/manager/organizations').query({ name: 'Search Customer', pageSize: 5, page: 3 });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ total: 12, page: 1, pageSize: 5 });
    expect(first.body.organizations).toHaveLength(5);
    expect(second.body.organizations).toHaveLength(5);
    expect(last.body.organizations).toHaveLength(2);
    const names = [...first.body.organizations, ...second.body.organizations, ...last.body.organizations].map((row) => row.name);
    expect(new Set(names).size).toBe(12);
    expect(names).toEqual([...names].sort());
    const pro = (await fixture.pool.query("SELECT id FROM plans WHERE seed_key='pro'")).rows[0].id;
    const filtered = await manager.get('/api/manager/organizations').query({ name: 'Search Customer', planId: pro, status: 'paused' });
    expect(filtered.status).toBe(200);
    expect(filtered.body.total).toBeGreaterThan(0);
    expect(filtered.body.organizations.every((row: { plan_name: string; status: string }) => row.plan_name === 'Pro' && row.status === 'paused')).toBe(true);
    expect((await manager.get('/api/manager/organizations').query({ name: "' OR 1=1 --" })).body.total).toBe(0);
    await fixture.pool.query("INSERT INTO organizations(slug,name) VALUES ('literal-search','Literal%_example')");
    expect((await manager.get('/api/manager/organizations').query({ name: '%_' })).body.total).toBe(1);
    expect((await manager.get('/api/manager/organizations').query({ status: 'unassigned' })).body.organizations.some((row: { name: string }) => row.name === 'Literal%_example')).toBe(true);
    expect((await manager.get('/api/manager/organizations').query({ pageSize: 51 })).status).toBe(400);
    expect((await manager.get('/api/manager/organizations').query({ status: 'invalid' })).status).toBe(400);
  });

  it('edits organization profiles and shows real activity only in the authorized organization', async () => {
    expect((await change('put', `/api/manager/organizations/${customerOrganization}`, { name: 'Updated organization profile' })).status).toBe(200);
    const own = await customer.get(`/api/organizations/${customerOrganization}`);
    expect(own.status).toBe(200);
    expect(own.body.organization.name).toBe('Updated organization profile');
    expect(own.body.activity[0]).toMatchObject({ action: 'organization.updated', details: { before: 'Isolated customer', after: 'Updated organization profile' } });
    const other = await manager.get('/api/organizations/1');
    expect(other.body.activity.some((entry: { details: { after: unknown } }) => entry.details.after === 'Updated organization profile')).toBe(false);
  });

  it('enforces manager authorization and CSRF on every management read and write', async () => {
    const plan = await newPlan();
    for (const path of ['/api/manager/plans', '/api/manager/features', '/api/manager/organizations', '/api/manager/assignable-versions', plan.path]) {
      expect((await request(app).get(path)).status).toBe(401);
      expect((await customer.get(path)).status).toBe(403);
    }
    for (const [method, path, body] of [
      ['post', '/api/manager/plans', plan.input], ['put', plan.path, { ...plan.input, revision: 1 }], ['delete', plan.path, { revision: 1 }],
      ['post', plan.path + '/publish', { revision: 1 }], ['post', '/api/manager/features', { key: 'unauthorized', name: 'Unauthorized' }],
      ['put', `/api/manager/organizations/${customerOrganization}`, { name: 'Unauthorized' }],
      ['post', `/api/manager/organizations/${customerOrganization}/subscription`, { versionId: plan.versionId, status: 'active' }],
    ] as const) expect((await change(method, path, body, customer, customerCsrf)).status).toBe(403);
    expect((await manager.post('/api/manager/features').send({ key: 'missing_csrf', name: 'Missing CSRF' })).status).toBe(403);
    expect((await customer.get('/api/organizations/1')).status).toBe(403);
  });

  it('preserves published versions, draft edits, archives, subscriptions, and audit entries across startup seeding', async () => {
    const free = (await fixture.pool.query("SELECT id FROM plans WHERE seed_key='free'")).rows[0];
    const next = await change('post', `/api/manager/plans/${free.id}/drafts`);
    expect(next.status).toBe(201);
    const path = `/api/manager/plans/${free.id}/versions/${next.body.versionId}`;
    expect((await change('put', path, input('Free revised', { monthly_price_cents: 0, export_limit: 0, featureIds: [viewFeature], revision: 1 }))).status).toBe(200);
    expect((await change('post', path + '/publish', { revision: 2 })).status).toBe(200);
    const visitor = request.agent(app);
    const session = await visitor.get('/api/auth/session');
    const registration = await visitor.post('/api/auth/register').set('X-CSRF-Token', session.body.csrfToken)
      .send({ name: 'Latest default user', email: 'latest.default@example.test', organizationName: 'Latest default organization', password: 'Latest default password!' });
    expect(registration.status).toBe(201);
    expect((await fixture.pool.query('SELECT plan_version_id FROM subscriptions WHERE organization_id=$1', [registration.body.user.organization_id])).rows[0].plan_version_id).toBe(next.body.versionId);
    const plansBefore = (await fixture.pool.query('SELECT id,name,seed_key FROM plans ORDER BY id')).rows;
    const before = (await fixture.pool.query('SELECT id,display_name,status,monthly_price_cents,export_limit,revision FROM plan_versions ORDER BY id')).rows;
    const subscriptions = (await fixture.pool.query('SELECT * FROM subscriptions ORDER BY id')).rows;
    const activityCount = Number((await fixture.pool.query('SELECT count(*) FROM audit_logs')).rows[0].count);
    await prepareDatabase(fixture.url);
    expect((await fixture.pool.query('SELECT id,name,seed_key FROM plans ORDER BY id')).rows).toEqual(plansBefore);
    expect((await fixture.pool.query('SELECT id,display_name,status,monthly_price_cents,export_limit,revision FROM plan_versions ORDER BY id')).rows).toEqual(before);
    expect((await fixture.pool.query('SELECT * FROM subscriptions ORDER BY id')).rows).toEqual(subscriptions);
    expect(Number((await fixture.pool.query('SELECT count(*) FROM audit_logs')).rows[0].count)).toBe(activityCount);
  });
});
