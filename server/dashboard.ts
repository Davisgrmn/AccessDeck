import { Router } from 'express';
import type { Database } from './app.js';
import type { authentication, User } from './auth.js';
import { accessDecision, organizationState, usageSnapshot, type Clock } from './access.js';
import { recentActivity } from './activity.js';
import { transaction } from './management-db.js';

export function dashboard(database: Database, auth: ReturnType<typeof authentication>, clock?: Clock) {
  const router = Router();
  router.use(auth.load, auth.requireUser);
  router.get('/', async (_request, response) => {
    const user = response.locals.user as User;
    if (user.role === 'product_manager') {
      const [result, plans, signups, activity] = await Promise.all([database.query(`SELECT
        (SELECT count(*)::integer FROM organizations) AS organizations,
        (SELECT count(*)::integer FROM users WHERE role='customer' AND is_active) AS customers,
        (SELECT count(*)::integer FROM plans WHERE archived_at IS NULL) AS plans`),
      database.query(`SELECT p.id,p.name,count(s.id)::integer AS organizations FROM plans p
        JOIN plan_versions v ON v.plan_id=p.id AND v.status='published'
        LEFT JOIN subscriptions s ON s.plan_version_id=v.id AND s.status='active'
        WHERE p.archived_at IS NULL GROUP BY p.id,p.name ORDER BY min(v.monthly_price_cents),p.id`),
      database.query(`SELECT to_char(d.day,'YYYY-MM-DD') AS date,count(u.id)::integer AS customers
        FROM generate_series(((($1::timestamptz AT TIME ZONE 'UTC')::date)-13)::timestamp,
          (($1::timestamptz AT TIME ZONE 'UTC')::date)::timestamp,interval '1 day') d(day)
        LEFT JOIN users u ON u.role='customer' AND u.is_active
          AND u.created_at >= d.day AT TIME ZONE 'UTC' AND u.created_at < (d.day+interval '1 day') AT TIME ZONE 'UTC'
        GROUP BY d.day ORDER BY d.day`, [(clock ? clock() : new Date()).toISOString()]),
      recentActivity(database, null)]);
      response.json({ user, summary: result.rows[0], plans: plans.rows, signups: signups.rows, activity });
    } else {
      const result = await transaction(database, async (client) => {
        await client.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [user.organization_id]);
        const state = await organizationState(client, user.organization_id!, clock);
        return { usage: usageSnapshot(state), monthly_price_cents: state.monthly_price_cents, features: state.features,
          access: { reports: accessDecision(state, 'view_reports'), summary: accessDecision(state, 'expanded_summary'), export: accessDecision(state, 'export_csv') },
          activity: await recentActivity(client, state.id) };
      });
      response.json({ user, ...result });
    }
  });
  return router;
}
