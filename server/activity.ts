import { Router, type ErrorRequestHandler } from 'express';
import type { Database } from './app.js';
import type { authentication } from './auth.js';
import { id, InputError } from './management-db.js';

// New exports have an audit entry. Include older usage records only when that
// entry is absent, so one generated export appears once in the history.
const activitySql = `WITH activity AS (
  SELECT 'audit:'||a.id AS id,'audit' AS source,a.id AS record_id,a.organization_id,o.name AS organization_name,
    a.actor_user_id,COALESCE(u.name,'System') AS actor,a.action,
    COALESCE(a.details->>'outcome','succeeded') AS outcome,a.target_type,a.target_id,a.details,a.created_at
  FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id LEFT JOIN organizations o ON o.id=a.organization_id
  UNION ALL
  SELECT 'usage:'||e.id,'usage',e.id,e.organization_id,o.name,e.actor_user_id,COALESCE(u.name,'System'),
    'export.generated','allowed','demo_report',e.report_id,
    jsonb_build_object('outcome','allowed','export_id',e.id,'quantity',e.quantity,
      'explanation','Generated CSV export #'||e.id||'; consumed one export.'),e.created_at
  FROM usage_events e JOIN organizations o ON o.id=e.organization_id LEFT JOIN users u ON u.id=e.actor_user_id
  WHERE NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.organization_id=e.organization_id
    AND a.action='export.generated' AND a.details->>'export_id'=e.id::text)
)`;

export async function recentActivity(database: Database, organizationId: number | null, limit = 8) {
  return (await database.query(`${activitySql} SELECT * FROM activity
    WHERE ($1::integer IS NULL OR organization_id=$1) ORDER BY created_at DESC,id DESC LIMIT $2`, [organizationId, limit])).rows;
}

function queryText(value: unknown, label: string, maximum: number) {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || value.length > maximum) throw new InputError(`Choose a valid ${label}.`);
  return value.trim();
}

function dateFilter(value: unknown, label: string) {
  const result = queryText(value, label, 10);
  if (result && (!/^\d{4}-\d{2}-\d{2}$/.test(result) || result.startsWith('0000-')
    || !Number.isFinite(new Date(result + 'T00:00:00Z').getTime())
    || new Date(result + 'T00:00:00Z').toISOString().slice(0, 10) !== result)) throw new InputError(`Choose a valid ${label}.`);
  return result ? result + 'T00:00:00.000Z' : null;
}

export function activity(database: Database, auth: ReturnType<typeof authentication>) {
  const router = Router();
  router.use(auth.load, auth.requireUser, auth.requireManager);
  router.get('/', async (request, response) => {
    const organization = queryText(request.query.organizationId, 'organization', 10);
    const organizationId = organization ? id(organization) : null;
    const action = queryText(request.query.action, 'action', 80);
    const outcome = queryText(request.query.outcome, 'outcome', 20);
    if (outcome && !['allowed', 'denied', 'succeeded'].includes(outcome)) throw new InputError('Choose a valid outcome.');
    const from = dateFilter(request.query.from, 'start date');
    const to = dateFilter(request.query.to, 'end date');
    if (from && to && from > to) throw new InputError('The start date must be on or before the end date.');
    const q = queryText(request.query.q, 'search text', 100);
    const page = id(request.query.page ?? 1);
    const pageSize = id(request.query.pageSize ?? 20);
    if (page > 100000 || pageSize > 50) throw new InputError('Choose a page up to 100000 and 1–50 results per page.');
    const escaped = q.replace(/[\\%_]/g, '\\$&');
    // A UTC date always spans 24 hours, including across the database timezone's DST changes.
    const result = await database.query(`${activitySql}, filtered AS (
      SELECT * FROM activity WHERE ($1::integer IS NULL OR organization_id=$1)
        AND ($2::text='' OR action=$2) AND ($3::text='' OR outcome=$3)
        AND ($4::timestamptz IS NULL OR created_at >= $4)
        AND ($5::timestamptz IS NULL OR created_at < $5::timestamptz + interval '24 hours')
        AND ($6::text='' OR concat_ws(' ',actor,organization_name,action,target_type,target_id::text,details::text) ILIKE $6)
    ) SELECT (SELECT count(*)::integer FROM filtered) AS total,
      COALESCE((SELECT jsonb_agg(result ORDER BY result.created_at DESC,result.id DESC) FROM
        (SELECT * FROM filtered ORDER BY created_at DESC,id DESC LIMIT $7 OFFSET $8) result),'[]'::jsonb) AS events,
      COALESCE((SELECT jsonb_agg(action ORDER BY action) FROM (SELECT DISTINCT action FROM activity) actions),'[]'::jsonb) AS actions,
      COALESCE((SELECT jsonb_agg(result ORDER BY lower(result.name),result.id) FROM
        (SELECT id,name FROM organizations) result),'[]'::jsonb) AS organizations`,
    [organizationId, action, outcome, from, to, q ? `%${escaped}%` : '', pageSize, (page - 1) * pageSize]);
    response.json({ ...result.rows[0], page, pageSize });
  });
  const errors: ErrorRequestHandler = (error, _request, response, next) => {
    if (error instanceof InputError) { response.status(error.status).json({ error: error.message }); return; }
    next(error);
  };
  router.use(errors);
  return router;
}
