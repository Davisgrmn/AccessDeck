import { Router } from 'express';
import type { Database } from './app.js';
import type { authentication, User } from './auth.js';
import { organizationState, usageSnapshot, type Clock } from './access.js';
import { recentActivity } from './activity.js';
import { transaction } from './management-db.js';

export function dashboard(database: Database, auth: ReturnType<typeof authentication>, clock?: Clock) {
  const router = Router();
  router.use(auth.load, auth.requireUser);
  router.get('/', async (_request, response) => {
    const user = response.locals.user as User;
    if (user.role === 'product_manager') {
      const result = await database.query(`SELECT
        (SELECT count(*)::integer FROM organizations) AS organizations,
        (SELECT count(*)::integer FROM users WHERE role='customer' AND is_active) AS customers,
        (SELECT count(*)::integer FROM plans WHERE archived_at IS NULL) AS plans`);
      response.json({ user, summary: result.rows[0], activity: await recentActivity(database, null) });
    } else {
      const result = await transaction(database, async (client) => {
        await client.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE', [user.organization_id]);
        const state = await organizationState(client, user.organization_id!, clock);
        return { usage: usageSnapshot(state), monthly_price_cents: state.monthly_price_cents, features: state.features,
          activity: await recentActivity(client, state.id) };
      });
      response.json({ user, ...result });
    }
  });
  return router;
}
