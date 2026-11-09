import type { Database } from './app.js';
import { InputError } from './management-db.js';

export const capabilities = ['view_reports', 'expanded_summary', 'export_csv'] as const;
export type Capability = typeof capabilities[number];
export type Clock = (() => Date) | undefined;
export type OrganizationState = {
  id: number; name: string; created_at: Date; plan_id: number | null; plan_version_id: number | null;
  plan_name: string | null; version_number: number | null; monthly_price_cents: number | null;
  export_limit: number | null; status: string | null; version_status: string | null; changed_at: Date | null;
  plan_archived_at: Date | null; used_count: number; period_start: string; period_end: string; observed_at: string;
  features: { key: string; name: string }[];
};

export function utcMonthWindow(instant: Date) {
  if (!Number.isFinite(instant.getTime())) throw new Error('Invalid usage clock.');
  return { start: new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), 1)).toISOString(),
    end: new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth() + 1, 1)).toISOString() };
}

// Called after acquiring the organization lock, including at month boundaries.
export async function organizationState(client: Database, organizationId: number, clock?: Clock): Promise<OrganizationState> {
  const instant = clock ? clock() : (await client.query('SELECT clock_timestamp() AS instant')).rows[0].instant as Date;
  const window = utcMonthWindow(instant);
  const row = (await client.query(`
    SELECT o.id,o.name,o.created_at,v.plan_id,v.id AS plan_version_id,v.display_name AS plan_name,
      v.version_number,v.monthly_price_cents,v.export_limit,v.status AS version_status,s.status,s.changed_at,
      p.archived_at AS plan_archived_at,COALESCE(u.used_count,0) AS used_count,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('key',f.key,'name',f.name) ORDER BY f.name)
        FROM plan_entitlements e JOIN features f ON f.id=e.feature_id WHERE e.plan_version_id=v.id AND e.enabled),'[]'::jsonb) AS features
    FROM organizations o LEFT JOIN subscriptions s ON s.organization_id=o.id
    LEFT JOIN plan_versions v ON v.id=s.plan_version_id LEFT JOIN plans p ON p.id=v.plan_id
    LEFT JOIN usage_periods u ON u.organization_id=o.id AND u.metric='csv_exports' AND u.period_start=$2::timestamptz
    WHERE o.id=$1
  `, [organizationId, window.start])).rows[0];
  if (!row) throw new InputError('Organization not found.', 404);
  return { ...row, period_start: window.start, period_end: window.end, observed_at: instant.toISOString() } as OrganizationState;
}

export function usageSnapshot(state: OrganizationState) {
  return { organization_id: state.id, organization_name: state.name, plan_name: state.plan_name,
    version_number: state.version_number, subscription_status: state.status,
    used: state.used_count, limit: state.export_limit ?? 0, remaining: Math.max(0, (state.export_limit ?? 0) - state.used_count),
    period_start: state.period_start, period_end: state.period_end };
}

export function accessDecision(state: OrganizationState, feature: Capability) {
  const label = { view_reports: 'Report viewing', expanded_summary: 'Expanded summary', export_csv: 'CSV export' }[feature];
  const terms = `${state.plan_name ?? 'Unassigned plan'} v${state.version_number ?? '—'}`;
  let code = 'allowed';
  let explanation = `${label} is included in ${terms}; the subscription is active.`;
  if (!state.plan_version_id) {
    code = 'no_subscription'; explanation = 'This organization has no assigned subscription.';
  } else if (state.status !== 'active') {
    code = 'subscription_inactive'; explanation = `The subscription is ${state.status ?? 'unassigned'}. Activate it before using reports or generating new exports.`;
  } else if (state.version_status !== 'published') {
    code = 'unpublished_plan'; explanation = 'The assigned plan version is not published.';
  } else if (!state.features.some((item) => item.key === feature)) {
    code = 'feature_not_included'; explanation = `${label} is not included in the assigned ${terms}.`;
  } else if (feature !== 'view_reports' && !state.features.some((item) => item.key === 'view_reports')) {
    code = 'report_viewing_required'; explanation = `${label} is included, but report viewing is not included in ${terms}.`;
  } else if (feature === 'export_csv' && state.used_count >= (state.export_limit ?? 0)) {
    code = 'quota_exhausted'; explanation = `CSV export is included, but ${state.used_count} of ${state.export_limit ?? 0} exports have been used this UTC month. The next window starts ${state.period_end}.`;
  } else if (feature === 'export_csv') {
    explanation = `CSV export is included in ${terms}. ${state.used_count} of ${state.export_limit} exports have been used this UTC month; ${Math.max(0, (state.export_limit ?? 0) - state.used_count)} remain.`;
  }
  return { feature, allowed: code === 'allowed', code, explanation, ...usageSnapshot(state) };
}

export type Decision = ReturnType<typeof accessDecision>;

export function reportRows(value: unknown): { label: string; value: number }[] {
  if (!Array.isArray(value) || value.some((row) => !row || typeof row.label !== 'string' || typeof row.value !== 'number' || !Number.isFinite(row.value))) {
    throw new Error('Report data is invalid.');
  }
  return value;
}

export function reportCsv(value: unknown): string {
  const quote = (cell: string) => '"' + cell.replaceAll('"', '""') + '"';
  const label = (cell: string) => /^[\s]*[=+\-@]/.test(cell) || /^[\t\r\n]/.test(cell) ? "'" + cell : cell;
  return ['"Metric","Sample value"', ...reportRows(value).map((row) => `${quote(label(row.label))},${quote(String(row.value))}`)].join('\r\n') + '\r\n';
}
