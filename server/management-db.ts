import type { Database } from './app.js';
import type { User } from './auth.js';

export class InputError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export async function transaction<T>(database: Database, action: (client: Database) => Promise<T>): Promise<T> {
  if (!database.connect) throw new Error('A connection pool is required for management changes.');
  const client = await database.connect();
  if (!client.release) throw new Error('A pooled connection is required for management changes.');
  const release = client.release.bind(client);
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { release(); }
}

export function id(value: unknown): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && /^[1-9][0-9]*$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 2147483647) throw new InputError('Choose a valid record ID.');
  return parsed;
}

export function text(value: unknown, label: string, maximum: number, optional = false): string {
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.trim().length > maximum) {
    throw new InputError(`${label} must ${optional ? '' : 'not be empty and must '}contain at most ${maximum} characters.`);
  }
  return value.trim();
}

export function whole(value: unknown, label: string, maximum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > maximum) {
    throw new InputError(`${label} must be a whole number from 0 to ${maximum}.`);
  }
  return value;
}

export function planInput(body: Record<string, unknown>) {
  if (!Array.isArray(body.featureIds) || body.featureIds.length > 1000) throw new InputError('Choose the included features.');
  const featureIds = body.featureIds.map(id);
  if (new Set(featureIds).size !== featureIds.length) throw new InputError('Each feature may be included once.');
  return { name: text(body.name, 'Plan name', 80), description: text(body.description ?? '', 'Description', 1000, true),
    price: whole(body.monthly_price_cents, 'Monthly price in cents', 100000000), quota: whole(body.export_limit, 'Export allowance', 1000000), featureIds };
}

export function checkRevision(row: Record<string, unknown>, revision: unknown) {
  if (id(revision) !== row.revision) throw new InputError('This record changed in another tab. Reload before saving.', 409);
}

export async function audit(client: Database, user: User, action: string, type: string, target: number, details: Record<string, unknown>, organization: number | null = null) {
  await client.query('INSERT INTO audit_logs(actor_user_id,organization_id,action,target_type,target_id,details) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
    [user.id, organization, action, type, target, JSON.stringify({ outcome: 'succeeded', ...details })]);
}

export async function includeFeatures(client: Database, versionId: number, featureIds: number[]) {
  const features = await client.query('SELECT id,archived_at FROM features WHERE id=ANY($1::integer[]) FOR SHARE', [featureIds]);
  if (features.rows.length !== featureIds.length || features.rows.some((feature) => feature.archived_at)) {
    throw new InputError('Choose existing, active features. Archived features must be removed from a new draft.');
  }
  await client.query('DELETE FROM plan_entitlements WHERE plan_version_id=$1', [versionId]);
  await client.query('INSERT INTO plan_entitlements(plan_version_id,feature_id,enabled) SELECT $1,unnest($2::integer[]),true', [versionId, featureIds]);
}
