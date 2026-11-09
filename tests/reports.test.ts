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
let instant = new Date('2026-11-15T12:00:00Z');
let sequence = 0;
const password = 'Checkpoint four test password!';
const clock = () => new Date(instant);

beforeAll(async () => {
  fixture = await temporaryDatabase();
  await prepareDatabase(fixture.url);
  await provisionManager(fixture.pool, 'Export Manager', 'exports.manager@example.test', password);
  app = createApp(fixture.pool, undefined, { clock });
  manager = request.agent(app);
  const session = await manager.get('/api/auth/session');
  const login = await manager.post('/api/auth/login').set('X-CSRF-Token', session.body.csrfToken).send({ email: 'exports.manager@example.test', password });
  expect(login.status).toBe(200);
  managerToken = login.body.csrfToken;
}, 30000);
afterAll(async () => { await fixture?.cleanup(); }, 30000);

async function account(limit = 10, features = ['view_reports', 'expanded_summary', 'export_csv']) {
  const number = ++sequence;
  const agent = request.agent(app);
  const session = await agent.get('/api/auth/session');
  const registration = await agent.post('/api/auth/register').set('X-CSRF-Token', session.body.csrfToken)
    .send({ name: 'Export Customer', email: `export.customer.${number}@example.test`, organizationName: `Export organization ${number}`, password });
  expect(registration.status).toBe(201);
  const organizationId = registration.body.user.organization_id as number;
  const token = registration.body.csrfToken as string;
  const featureIds = (await fixture.pool.query('SELECT id FROM features WHERE key=ANY($1::text[]) ORDER BY id', [features])).rows.map((row) => row.id);
  const created = await manager.post('/api/manager/plans').set('X-CSRF-Token', managerToken).send({ name: `Export test plan ${number}`, description: '', monthly_price_cents: 1900, export_limit: limit, featureIds });
  expect(created.status).toBe(201);
  const versionId = created.body.versionId as number;
  const planId = created.body.planId as number;
  expect((await manager.post(`/api/manager/plans/${planId}/versions/${versionId}/publish`).set('X-CSRF-Token', managerToken).send({ revision: 1 })).status).toBe(200);
  expect((await manager.post(`/api/manager/organizations/${organizationId}/subscription`).set('X-CSRF-Token', managerToken).send({ versionId, status: 'active' })).status).toBe(200);
  const reportId = (await fixture.pool.query('SELECT id FROM demo_reports WHERE organization_id=$1', [organizationId])).rows[0].id as number;
  return { agent, organizationId, token, reportId, versionId, planId, userId: registration.body.user.id as number, base: `/api/organizations/${organizationId}` };
}
type Account = Awaited<ReturnType<typeof account>>;
function exportCsv(subject: Account, key = `request-${++sequence}`, reportId = subject.reportId) {
  return subject.agent.post(subject.base + '/exports').set('X-CSRF-Token', subject.token).send({ reportId, requestKey: key });
}
async function counts(subject: Account) {
  return (await fixture.pool.query(`SELECT
    (SELECT COALESCE(sum(used_count),0)::integer FROM usage_periods WHERE organization_id=$1) AS used,
    (SELECT count(*)::integer FROM usage_events WHERE organization_id=$1) AS events`, [subject.organizationId])).rows[0];
}

describe('checkpoint 4 reports, feature checks, and access explanations', () => {
  it('serves owned report previews and the entitled expanded summary', async () => {
    const subject = await account();
    const list = await subject.agent.get(subject.base + '/reports');
    expect(list.status).toBe(200);
    expect(list.body.reports).toHaveLength(1);
    expect(list.body.reportAccess.allowed).toBe(true);
    expect(list.body.exportAccess).toMatchObject({ allowed: true, remaining: 10 });
    const preview = await subject.agent.get(subject.base + `/reports/${subject.reportId}`);
    expect(preview.status).toBe(200);
    expect(preview.body.report.sample_data).toHaveLength(2);
    const summary = await subject.agent.post(subject.base + `/reports/${subject.reportId}/summary`).set('X-CSRF-Token', subject.token).send({});
    expect(summary.status).toBe(200);
    expect(summary.body.summary).toMatchObject({ metric_count: 2, organization_report_count: 1, metrics: ['Sample projects', 'Sample reports'] });
    expect(await counts(subject)).toEqual({ used: 0, events: 0 });
  });

  it('blocks preview data in every API when report viewing is not included', async () => {
    const subject = await account(10, ['export_csv', 'expanded_summary']);
    const root = await subject.agent.get(subject.base);
    expect(root.status).toBe(200);
    expect(root.body.reports).toEqual([]);
    expect(root.body.reportAccess).toMatchObject({ allowed: false, code: 'feature_not_included' });
    expect((await subject.agent.get(subject.base + '/reports')).body.reports).toEqual([]);
    const preview = await subject.agent.get(subject.base + `/reports/${subject.reportId}`);
    expect(preview.status).toBe(403);
    expect(preview.body).not.toHaveProperty('report');
    const exported = await exportCsv(subject);
    expect(exported.status).toBe(403);
    expect(exported.body.decision.code).toBe('report_viewing_required');
    const summary = await subject.agent.post(subject.base + `/reports/${subject.reportId}/summary`).set('X-CSRF-Token', subject.token).send({});
    expect(summary.status).toBe(403);
    expect(summary.body).not.toHaveProperty('summary');
    expect(await counts(subject)).toEqual({ used: 0, events: 0 });
  });

  it('enforces expanded-summary and export entitlements on direct requests', async () => {
    const subject = await account(10, ['view_reports']);
    expect((await subject.agent.get(subject.base + `/reports/${subject.reportId}`)).status).toBe(200);
    expect((await subject.agent.post(subject.base + `/reports/${subject.reportId}/summary`).set('X-CSRF-Token', subject.token).send({})).status).toBe(403);
    const result = await exportCsv(subject);
    expect(result.status).toBe(403);
    expect(result.body.decision.code).toBe('feature_not_included');
    expect(await counts(subject)).toEqual({ used: 0, events: 0 });
  });

  it('denies paused, canceled, missing, and draft subscriptions without using allowance', async () => {
    const subject = await account();
    for (const status of ['paused', 'canceled']) {
      await fixture.pool.query('UPDATE subscriptions SET status=$1 WHERE organization_id=$2', [status, subject.organizationId]);
      const result = await exportCsv(subject);
      expect(result.status).toBe(403);
      expect(result.body.decision).toMatchObject({ code: 'subscription_inactive', subscription_status: status });
      expect((await subject.agent.get(subject.base)).body.reports).toEqual([]);
    }
    const draft = (await manager.post(`/api/manager/plans/${subject.planId}/drafts`).set('X-CSRF-Token', managerToken).send({})).body.versionId;
    await fixture.pool.query("UPDATE subscriptions SET status='active',plan_version_id=$1 WHERE organization_id=$2", [draft, subject.organizationId]);
    expect((await exportCsv(subject)).body.decision.code).toBe('unpublished_plan');
    await fixture.pool.query('DELETE FROM subscriptions WHERE organization_id=$1', [subject.organizationId]);
    expect((await exportCsv(subject)).body.decision.code).toBe('no_subscription');
    expect(await counts(subject)).toEqual({ used: 0, events: 0 });
  });

  it('records manager access explanations without consuming quota', async () => {
    const subject = await account(0);
    const check = await manager.post(subject.base + '/access-check').set('X-CSRF-Token', managerToken).send({ feature: 'export_csv' });
    expect(check.status).toBe(200);
    expect(check.body.decision).toMatchObject({ allowed: false, code: 'quota_exhausted', used: 0, limit: 0 });
    expect(check.body.decision.explanation).toContain('UTC month');
    expect((await manager.post(subject.base + '/access-check').set('X-CSRF-Token', managerToken).send({ feature: 'arbitrary' })).status).toBe(400);
    const activity = (await manager.get(subject.base)).body.activity;
    expect(activity[0]).toMatchObject({ action: 'access.checked', details: { outcome: 'denied', feature: 'export_csv' } });
    expect(await counts(subject)).toEqual({ used: 0, events: 0 });
  });
});

describe('checkpoint 4 export correctness', () => {
  it('generates a CSV, consumes one unit, and provides an owned download and dated history', async () => {
    const subject = await account();
    const result = await exportCsv(subject);
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({ replayed: false, usage: { used: 1, limit: 10, remaining: 9 } });
    expect(result.body.export.csv_data).toContain('"Sample projects","3"\r\n');
    expect(await counts(subject)).toEqual({ used: 1, events: 1 });
    const download = await subject.agent.get(subject.base + '/exports/' + result.body.export.id);
    expect(download.status).toBe(200);
    expect(download.headers['content-type']).toContain('text/csv');
    expect(download.headers['content-disposition']).toContain('attachment; filename="report-');
    expect(download.text).toBe(result.body.export.csv_data);
    expect(await counts(subject)).toEqual({ used: 1, events: 1 });
    const usage = await subject.agent.get(subject.base + '/usage');
    expect(usage.body.events[0]).toMatchObject({ report_title: 'Welcome report', actor: 'Export Customer', quantity: 1, downloadable: true });
    expect((await subject.agent.get(subject.base)).body.activity[0].action).toBe('export.generated');
  });

  it('denies a new export at quota and records the denial without counting it', async () => {
    const subject = await account(1);
    expect((await exportCsv(subject, 'first-request')).status).toBe(201);
    const denied = await exportCsv(subject, 'second-request');
    expect(denied.status).toBe(403);
    expect(denied.body.decision).toMatchObject({ code: 'quota_exhausted', used: 1, limit: 1, remaining: 0 });
    expect(await counts(subject)).toEqual({ used: 1, events: 1 });
    expect((await subject.agent.get(subject.base)).body.activity[0].action).toBe('export.denied');
  });

  it('allows exactly one of two simultaneous requests competing for the last unit', async () => {
    const subject = await account(1);
    const results = await Promise.all([exportCsv(subject, 'concurrent-one'), exportCsv(subject, 'concurrent-two')]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 403]);
    expect(results.find((result) => result.status === 403)!.body.decision.code).toBe('quota_exhausted');
    expect(await counts(subject)).toEqual({ used: 1, events: 1 });
  });

  it('deduplicates simultaneous identical requests and reuses the exact saved CSV at quota', async () => {
    const subject = await account(1);
    const results = await Promise.all([exportCsv(subject, 'identical-request'), exportCsv(subject, 'identical-request')]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 201]);
    expect(results[0].body.export).toEqual(results[1].body.export);
    await fixture.pool.query(`UPDATE demo_reports SET sample_data='[{"label":"Changed after export","value":999}]' WHERE id=$1`, [subject.reportId]);
    const replay = await exportCsv(subject, 'identical-request');
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.export).toEqual(results[0].body.export);
    expect(replay.body.export.csv_data).not.toContain('999');
    expect(await counts(subject)).toEqual({ used: 1, events: 1 });
  });

  it('binds request keys to reports within an organization and isolates identical keys across organizations', async () => {
    const first = await account();
    const second = await account();
    const another = (await fixture.pool.query("INSERT INTO demo_reports(organization_id,slug,title) VALUES ($1,'another','Another report') RETURNING id", [first.organizationId])).rows[0].id;
    const original = await exportCsv(first, 'shared-request-key');
    expect(original.status).toBe(201);
    expect((await exportCsv(first, 'shared-request-key', another)).status).toBe(409);
    expect((await exportCsv(second, 'shared-request-key')).status).toBe(201);
    expect(await counts(first)).toEqual({ used: 1, events: 1 });
    expect(await counts(second)).toEqual({ used: 1, events: 1 });
  });

  it('rolls back counters and results when recording an export fails after the counter update', async () => {
    const subject = await account(1);
    await fixture.pool.query(`CREATE FUNCTION fail_test_export() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.organization_id=${subject.organizationId} THEN RAISE EXCEPTION 'Forced test failure'; END IF; RETURN NEW; END; $$;
      CREATE TRIGGER fail_test_export BEFORE INSERT ON usage_events FOR EACH ROW EXECUTE FUNCTION fail_test_export();`);
    try {
      expect((await exportCsv(subject, 'rollback-request')).status).toBe(500);
      expect(await counts(subject)).toEqual({ used: 0, events: 0 });
    } finally { await fixture.pool.query('DROP TRIGGER fail_test_export ON usage_events; DROP FUNCTION fail_test_export();'); }
    expect((await exportCsv(subject, 'rollback-request')).status).toBe(201);
    expect(await counts(subject)).toEqual({ used: 1, events: 1 });
  });

  it('does not consume quota for malformed report data, missing reports, or invalid request keys', async () => {
    const subject = await account();
    expect((await exportCsv(subject, 'invalid-key-report', 2147483647)).status).toBe(404);
    expect((await exportCsv(subject, 'short')).status).toBe(400);
    await fixture.pool.query(`UPDATE demo_reports SET sample_data='[{"label":"Malformed","value":"string"}]' WHERE id=$1`, [subject.reportId]);
    expect((await exportCsv(subject, 'malformed-data')).status).toBe(500);
    expect(await counts(subject)).toEqual({ used: 0, events: 0 });
  });

  it('preserves consumed usage through downgrades and upgrades and retains assigned version terms', async () => {
    const subject = await account(2);
    await exportCsv(subject, 'before-downgrade');
    const next = (await manager.post(`/api/manager/plans/${subject.planId}/drafts`).set('X-CSRF-Token', managerToken).send({})).body.versionId;
    const features = (await fixture.pool.query("SELECT id FROM features WHERE key IN ('view_reports','expanded_summary','export_csv')")).rows.map((row) => row.id);
    await manager.put(`/api/manager/plans/${subject.planId}/versions/${next}`).set('X-CSRF-Token', managerToken).send({ name: `Downgrade plan ${sequence}`, description: '', monthly_price_cents: 0, export_limit: 0, featureIds: features, revision: 1 });
    expect((await manager.post(`/api/manager/plans/${subject.planId}/versions/${next}/publish`).set('X-CSRF-Token', managerToken).send({ revision: 2 })).status).toBe(200);
    expect((await subject.agent.get(subject.base + '/usage')).body.usage.limit).toBe(2);
    await manager.post(`/api/manager/organizations/${subject.organizationId}/subscription`).set('X-CSRF-Token', managerToken).send({ versionId: next, status: 'active' });
    const denied = await exportCsv(subject, 'after-downgrade');
    expect(denied.status).toBe(403);
    expect(denied.body.decision).toMatchObject({ used: 1, limit: 0, remaining: 0 });
    await manager.post(`/api/manager/organizations/${subject.organizationId}/subscription`).set('X-CSRF-Token', managerToken).send({ versionId: subject.versionId, status: 'active' });
    expect((await exportCsv(subject, 'after-upgrade')).status).toBe(201);
    expect(await counts(subject)).toEqual({ used: 2, events: 2 });
  });

  it('starts a fresh UTC calendar window and replays an older result without counting it in the new month', async () => {
    const subject = await account(1);
    const previous = new Date(instant);
    try {
      instant = new Date('2026-12-31T23:59:59.999Z');
      const old = await exportCsv(subject, 'year-end-request');
      expect(old.status).toBe(201);
      expect(old.body.usage.period_start).toBe('2026-12-01T00:00:00.000Z');
      expect(old.body.export.created_at).toBe('2026-12-31T23:59:59.999Z');
      instant = new Date('2027-01-01T00:00:00.000Z');
      expect((await subject.agent.get(subject.base + '/usage')).body.usage).toMatchObject({ used: 0, remaining: 1, period_start: '2027-01-01T00:00:00.000Z', period_end: '2027-02-01T00:00:00.000Z' });
      const replay = await exportCsv(subject, 'year-end-request');
      expect(replay.status).toBe(200);
      expect(replay.body.export).toEqual(old.body.export);
      expect(replay.body.usage.used).toBe(0);
      const newYear = await exportCsv(subject, 'new-year-request');
      expect(newYear.status).toBe(201);
      expect(newYear.body.export.created_at).toBe('2027-01-01T00:00:00.000Z');
      expect(await counts(subject)).toEqual({ used: 2, events: 2 });
      expect((await fixture.pool.query('SELECT used_count FROM usage_periods WHERE organization_id=$1 ORDER BY period_start', [subject.organizationId])).rows).toEqual([{ used_count: 1 }, { used_count: 1 }]);
    } finally { instant = previous; }
  });

  it('keeps saved exports and usage across application recreation and startup migrations', async () => {
    const subject = await account();
    const original = await exportCsv(subject, 'restart-request');
    await prepareDatabase(fixture.url);
    const restarted = createApp(fixture.pool, undefined, { clock });
    const newManager = request.agent(restarted);
    const loginSession = await newManager.get('/api/auth/session');
    expect(loginSession.status).toBe(200);
    const login = await newManager.post('/api/auth/login').set('X-CSRF-Token', loginSession.body.csrfToken)
      .send({ email: 'exports.manager@example.test', password });
    expect(login.status).toBe(200);
    const downloaded = await newManager.get(subject.base + '/exports/' + original.body.export.id);
    expect(downloaded.text).toBe(original.body.export.csv_data);
    const replay = await newManager.post(subject.base + '/exports').set('X-CSRF-Token', login.body.csrfToken).send({ reportId: subject.reportId, requestKey: 'restart-request' });
    expect(replay.status).toBe(200);
    expect(replay.body.export).toEqual(original.body.export);
    expect(await counts(subject)).toEqual({ used: 1, events: 1 });
  });
});

describe('checkpoint 4 organization and request boundaries', () => {
  it('blocks other organizations, report-ID tampering, export downloads, and missing CSRF', async () => {
    const subject = await account();
    const stranger = await account();
    const exported = await exportCsv(subject);
    for (const suffix of ['', '/reports', '/usage', `/reports/${subject.reportId}`, `/exports/${exported.body.export.id}`]) {
      expect((await stranger.agent.get(subject.base + suffix)).status).toBe(403);
      expect((await request(app).get(subject.base + suffix)).status).toBe(401);
    }
    expect((await stranger.agent.get(stranger.base + '/exports/' + exported.body.export.id)).status).toBe(404);
    expect((await exportCsv(stranger, 'foreign-report', subject.reportId)).status).toBe(404);
    expect((await subject.agent.post(subject.base + '/exports').send({ reportId: subject.reportId, requestKey: 'missing-csrf' })).status).toBe(403);
    expect((await subject.agent.post(subject.base + '/access-check').set('X-CSRF-Token', subject.token).send({ feature: 'export_csv' })).status).toBe(403);
    expect((await subject.agent.post(subject.base + `/reports/${subject.reportId}/summary`).send({})).status).toBe(403);
    expect(await counts(stranger)).toEqual({ used: 0, events: 0 });
  });

  it('applies the same organization quota to manager exports and retains archived plan entitlements', async () => {
    const subject = await account(1);
    await manager.post(`/api/manager/plans/${subject.planId}/archive`).set('X-CSRF-Token', managerToken).send({ archived: true });
    const exportFeature = (await fixture.pool.query("SELECT id,revision FROM features WHERE key='export_csv'")).rows[0];
    await manager.post(`/api/manager/features/${exportFeature.id}/archive`).set('X-CSRF-Token', managerToken).send({ revision: exportFeature.revision, archived: true });
    try {
      const generated = await manager.post(subject.base + '/exports').set('X-CSRF-Token', managerToken).send({ reportId: subject.reportId, requestKey: 'manager-request' });
      expect(generated.status).toBe(201);
      expect((await exportCsv(subject, 'customer-request')).status).toBe(403);
      expect(await counts(subject)).toEqual({ used: 1, events: 1 });
    } finally { await manager.post(`/api/manager/features/${exportFeature.id}/archive`).set('X-CSRF-Token', managerToken).send({ revision: exportFeature.revision + 1, archived: false }); }
  });
});
