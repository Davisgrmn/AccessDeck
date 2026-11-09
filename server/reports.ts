import { randomUUID } from 'node:crypto';
import { Router, type ErrorRequestHandler, type Response } from 'express';
import type { Database } from './app.js';
import type { authentication, User } from './auth.js';
import { accessDecision, capabilities, organizationState, reportCsv, reportRows, usageSnapshot, type Capability, type Clock, type OrganizationState } from './access.js';
import { audit, id, InputError, transaction } from './management-db.js';

export function reports(database: Database, auth: ReturnType<typeof authentication>, clock?: Clock) {
  const router = Router();
  router.use(auth.load, auth.requireUser);
  router.param('organizationId', (_request, response, next, value) => {
    const organizationId = id(value);
    const user = response.locals.user as User;
    if (user.role !== 'product_manager' && user.organization_id !== organizationId) {
      response.status(403).json({ error: 'You can only access your own organization.' }); return;
    }
    response.locals.organizationId = organizationId;
    next();
  });

  async function inOrganization<T>(response: Response, action: (client: Database, state: OrganizationState, user: User) => Promise<T>): Promise<T> {
    return transaction(database, async (client) => {
      // Plan assignment uses the same lock. Every export rechecks committed terms
      // after it acquires the lock, not the terms visible before waiting.
      const organizationId = response.locals.organizationId as number;
      if (!(await client.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [organizationId])).rows.length) throw new InputError('Organization not found.', 404);
      return action(client, await organizationState(client, organizationId, clock), response.locals.user);
    });
  }
  function decisions(state: OrganizationState) {
    return { reportAccess: accessDecision(state, 'view_reports'), summaryAccess: accessDecision(state, 'expanded_summary'), exportAccess: accessDecision(state, 'export_csv'), usage: usageSnapshot(state) };
  }
  async function ownedReport(client: Database, organizationId: number, reportId: number) {
    const report = (await client.query('SELECT id,title,sample_data,created_at FROM demo_reports WHERE organization_id=$1 AND id=$2', [organizationId, reportId])).rows[0];
    if (!report) throw new InputError('Report not found in this organization.', 404);
    return report;
  }

  router.get('/:organizationId', async (_request, response) => {
    const result = await inOrganization(response, async (client, state) => {
      const permission = accessDecision(state, 'view_reports');
      const previews = permission.allowed ? (await client.query('SELECT id,title,sample_data FROM demo_reports WHERE organization_id=$1 ORDER BY title,id', [state.id])).rows : [];
      const activity = await client.query(`SELECT a.id,a.action,a.details,a.created_at,COALESCE(u.name,'System') AS actor
        FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id WHERE a.organization_id=$1 ORDER BY a.created_at DESC,a.id DESC LIMIT 20`, [state.id]);
      const { features, ...organization } = state;
      return { organization, features, reports: previews, activity: activity.rows, reportAccess: permission };
    });
    response.json(result);
  });
  router.get('/:organizationId/reports', async (_request, response) => {
    const result = await inOrganization(response, async (client, state) => ({
      ...decisions(state), reports: accessDecision(state, 'view_reports').allowed
        ? (await client.query('SELECT id,title FROM demo_reports WHERE organization_id=$1 ORDER BY title,id', [state.id])).rows : [],
    }));
    response.json(result);
  });
  router.get('/:organizationId/reports/:reportId', async (request, response) => {
    const reportId = id(request.params.reportId);
    const result = await inOrganization(response, async (client, state, user) => {
      const decision = accessDecision(state, 'view_reports');
      if (!decision.allowed) {
        await audit(client, user, 'access.denied', 'organization', state.id, { ...decision, outcome: 'denied' }, state.id);
        return { status: 403, body: { error: decision.explanation, decision } };
      }
      const report = await ownedReport(client, state.id, reportId);
      await audit(client, user, 'report.viewed', 'demo_report', reportId, { explanation: `Viewed ${report.title}.`, outcome: 'allowed' }, state.id);
      return { status: 200, body: { report, ...decisions(state) } };
    });
    response.status(result.status).json(result.body);
  });
  router.post('/:organizationId/reports/:reportId/summary', auth.csrf, async (request, response) => {
    const reportId = id(request.params.reportId);
    const result = await inOrganization(response, async (client, state, user) => {
      const decision = accessDecision(state, 'expanded_summary');
      if (!decision.allowed) {
        await audit(client, user, 'access.denied', 'organization', state.id, { ...decision, outcome: 'denied' }, state.id);
        return { status: 403, body: { error: decision.explanation, decision } };
      }
      const report = await ownedReport(client, state.id, reportId);
      const rows = reportRows(report.sample_data);
      const reportCount = (await client.query('SELECT count(*)::integer AS count FROM demo_reports WHERE organization_id=$1', [state.id])).rows[0].count;
      await audit(client, user, 'access.allowed', 'demo_report', reportId, { ...decision, outcome: 'allowed' }, state.id);
      return { status: 200, body: { decision, summary: { title: report.title, metric_count: rows.length, organization_report_count: reportCount,
        metrics: rows.map((row) => row.label), created_at: report.created_at, plan_name: state.plan_name, version_number: state.version_number } } };
    });
    response.status(result.status).json(result.body);
  });
  router.post('/:organizationId/access-check', auth.requireManager, auth.csrf, async (request, response) => {
    if (!capabilities.includes(request.body?.feature)) throw new InputError('Choose report viewing, expanded summary, or CSV export.');
    const feature = request.body.feature as Capability;
    const decision = await inOrganization(response, async (client, state, user) => {
      const result = accessDecision(state, feature);
      await audit(client, user, 'access.checked', 'organization', state.id, { ...result, outcome: result.allowed ? 'allowed' : 'denied' }, state.id);
      return result;
    });
    response.json({ decision });
  });
  router.get('/:organizationId/usage', async (_request, response) => {
    const result = await inOrganization(response, async (client, state) => {
      const events = await client.query(`SELECT e.id,e.report_id,COALESCE(e.report_title,r.title) AS report_title,e.created_at,e.quantity,
        e.file_name IS NOT NULL AND e.csv_data IS NOT NULL AS downloadable,p.period_start,p.period_end,
        v.display_name AS plan_name,v.version_number,COALESCE(u.name,'System') AS actor
        FROM usage_events e JOIN usage_periods p ON p.id=e.usage_period_id JOIN demo_reports r ON r.id=e.report_id
        LEFT JOIN plan_versions v ON v.id=e.plan_version_id LEFT JOIN users u ON u.id=e.actor_user_id
        WHERE e.organization_id=$1 ORDER BY e.created_at DESC,e.id DESC LIMIT 50`, [state.id]);
      return { ...decisions(state), events: events.rows };
    });
    response.json(result);
  });
  router.post('/:organizationId/exports', auth.csrf, async (request, response) => {
    const reportId = id(request.body?.reportId);
    const requestKey = request.body?.requestKey;
    if (typeof requestKey !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(requestKey)) throw new InputError('Use an export request key containing 8–100 letters, digits, underscores, or hyphens.');
    const result = await inOrganization(response, async (client, state, user) => {
      const previous = (await client.query('SELECT id,report_id,report_title,csv_data,file_name,created_at FROM usage_events WHERE organization_id=$1 AND request_key=$2', [state.id, requestKey])).rows[0];
      if (previous) {
        // Organization authorization still applies. Recovering a completed result
        // remains possible after quota exhaustion, a new month, or a plan change.
        if (previous.report_id !== reportId) throw new InputError('This request key belongs to a different report. Start a new export.', 409);
        if (previous.csv_data === null || previous.file_name === null) throw new InputError('This older export has no saved CSV result. Start a new export.', 409);
        await audit(client, user, 'export.replayed', 'demo_report', reportId,
          { explanation: `Returned saved export #${previous.id}; no additional usage was consumed.`, outcome: 'allowed', export_id: previous.id }, state.id);
        return { status: 200, body: { export: previous, replayed: true, usage: usageSnapshot(state) } };
      }
      let decision = accessDecision(state, 'export_csv');
      if (decision.allowed) {
        const report = await ownedReport(client, state.id, reportId);
        const csv = reportCsv(report.sample_data);
        await client.query(`INSERT INTO usage_periods(organization_id,period_start,period_end) VALUES ($1,$2,$3)
          ON CONFLICT (organization_id,metric,period_start) DO NOTHING`, [state.id, state.period_start, state.period_end]);
        const period = (await client.query(`SELECT id,used_count FROM usage_periods WHERE organization_id=$1 AND metric='csv_exports' AND period_start=$2 FOR UPDATE`, [state.id, state.period_start])).rows[0];
        state.used_count = Number(period.used_count);
        decision = accessDecision(state, 'export_csv');
        if (decision.allowed) {
          const reference = randomUUID();
          const filename = `report-${reportId}-${reference}.csv`;
          const updated = await client.query('UPDATE usage_periods SET used_count=used_count+1 WHERE id=$1 AND used_count<$2 RETURNING used_count', [period.id, state.export_limit]);
          if (!updated.rows[0]) throw new Error('The export allowance changed unexpectedly.');
          state.used_count = Number(updated.rows[0].used_count);
          const saved = (await client.query(`INSERT INTO usage_events(organization_id,usage_period_id,request_key,report_id,result_reference,csv_data,file_name,report_title,actor_user_id,plan_version_id,created_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id,report_id,report_title,csv_data,file_name,created_at`,
          [state.id, period.id, requestKey, reportId, reference, csv, filename, report.title, user.id, state.plan_version_id, state.observed_at])).rows[0];
          await audit(client, user, 'export.generated', 'demo_report', reportId,
            { explanation: `Generated CSV export #${saved.id}; consumed one export.`, outcome: 'allowed', export_id: saved.id, plan_version_id: state.plan_version_id, used: state.used_count, period_start: state.period_start }, state.id);
          return { status: 201, body: { export: saved, replayed: false, usage: usageSnapshot(state) } };
        }
      }
      await audit(client, user, 'export.denied', 'organization', state.id, { ...decision, outcome: 'denied' }, state.id);
      return { status: 403, body: { error: decision.explanation, decision } };
    });
    response.status(result.status).json(result.body);
  });
  router.get('/:organizationId/exports/:exportId', async (request, response) => {
    const exportId = id(request.params.exportId);
    const result = await inOrganization(response, async (client, state) => {
      const event = (await client.query('SELECT csv_data,file_name FROM usage_events WHERE id=$1 AND organization_id=$2', [exportId, state.id])).rows[0];
      if (!event || event.csv_data === null || event.file_name === null) throw new InputError('Saved export not found.', 404);
      return event;
    });
    const filename = String(result.file_name).replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 200);
    response.type('text/csv').setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.send(result.csv_data);
  });

  const errors: ErrorRequestHandler = (error, _request, response, next) => {
    if (error instanceof InputError) { response.status(error.status).json({ error: error.message }); return; }
    next(error);
  };
  router.use(errors);
  return router;
}
