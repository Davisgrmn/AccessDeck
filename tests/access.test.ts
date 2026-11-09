import { describe, expect, it } from 'vitest';
import { accessDecision, reportCsv, utcMonthWindow, type OrganizationState } from '../server/access.js';

const state: OrganizationState = { id: 1, name: 'Test', created_at: new Date(), plan_id: 1, plan_version_id: 2,
  plan_name: 'Pro', version_number: 1, monthly_price_cents: 1900, export_limit: 10, status: 'active', version_status: 'published',
  changed_at: null, plan_archived_at: null, used_count: 9, period_start: '2026-11-01T00:00:00.000Z', period_end: '2026-12-01T00:00:00.000Z', observed_at: '2026-11-15T12:00:00.000Z',
  features: [{ key: 'view_reports', name: 'Reports' }, { key: 'expanded_summary', name: 'Summary' }, { key: 'export_csv', name: 'CSV' }] };

describe('UTC windows, access decisions, and CSV generation', () => {
  it('uses UTC calendar boundaries across offsets, leap years, and year changes', () => {
    expect(utcMonthWindow(new Date('2026-03-01T00:15:00+02:00'))).toEqual({ start: '2026-02-01T00:00:00.000Z', end: '2026-03-01T00:00:00.000Z' });
    expect(utcMonthWindow(new Date('2024-02-29T23:59:59Z'))).toEqual({ start: '2024-02-01T00:00:00.000Z', end: '2024-03-01T00:00:00.000Z' });
    expect(utcMonthWindow(new Date('2026-12-31T23:59:59Z'))).toEqual({ start: '2026-12-01T00:00:00.000Z', end: '2027-01-01T00:00:00.000Z' });
  });
  it('explains quota boundaries, inactive subscriptions, missing features, and prerequisite access', () => {
    expect(accessDecision(state, 'export_csv')).toMatchObject({ allowed: true, remaining: 1 });
    expect(accessDecision({ ...state, used_count: 10 }, 'export_csv')).toMatchObject({ allowed: false, code: 'quota_exhausted', remaining: 0 });
    expect(accessDecision({ ...state, used_count: 12, export_limit: 2 }, 'export_csv').remaining).toBe(0);
    expect(accessDecision({ ...state, status: 'paused' }, 'view_reports').code).toBe('subscription_inactive');
    expect(accessDecision({ ...state, features: [] }, 'expanded_summary').code).toBe('feature_not_included');
    expect(accessDecision({ ...state, features: [state.features[2]] }, 'export_csv').code).toBe('report_viewing_required');
    expect(accessDecision({ ...state, plan_version_id: null }, 'export_csv').code).toBe('no_subscription');
    expect(accessDecision({ ...state, version_status: 'draft' }, 'view_reports').code).toBe('unpublished_plan');
    expect(accessDecision({ ...state, plan_archived_at: new Date() }, 'export_csv').allowed).toBe(true);
  });
  it('quotes CSV labels, preserves numeric values, and neutralizes spreadsheet formulas', () => {
    const csv = reportCsv([{ label: 'A, "quoted"\nmetric', value: -3 }, { label: '=SUM(1,2)', value: 4 }, { label: '  @command', value: 0 }]);
    expect(csv).toBe('"Metric","Sample value"\r\n"A, ""quoted""\nmetric","-3"\r\n"\'=SUM(1,2)","4"\r\n"\'  @command","0"\r\n');
    expect(() => reportCsv([{ label: 'Invalid', value: 'not numeric' }])).toThrow('Report data is invalid');
    expect(() => reportCsv(null)).toThrow('Report data is invalid');
  });
});
