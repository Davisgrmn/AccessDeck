import { utcDate, type Usage } from '../reports';

export function UsageSummary({ usage }: { usage: Usage }) {
  const maximum = Math.max(usage.limit, 1);
  const percentage = usage.limit ? Math.min(100, usage.used / usage.limit * 100) : usage.used ? 100 : 0;
  return <section className="card p-4 my-4" aria-labelledby="usage-summary-title">
    <h2 className="h4" id="usage-summary-title">Monthly CSV usage</h2>
    <p>{usage.plan_name ?? 'Unassigned plan'}{usage.version_number ? ` · v${usage.version_number}` : ''} · {usage.subscription_status ?? 'No subscription'}</p>
    <p className="h3" data-testid="usage-total">{usage.used} / {usage.limit} exports used</p>
    <p data-testid="usage-remaining">{usage.remaining} exports remaining this UTC month.</p>
    <div className="progress mb-3" role="progressbar" aria-label="Monthly export allowance" aria-valuemin={0} aria-valuemax={maximum} aria-valuenow={Math.min(usage.used, maximum)} aria-valuetext={`${usage.used} exports used of ${usage.limit}`}><div className="progress-bar" style={{ width: percentage + '%' }} /></div>
    <p className="small text-secondary-emphasis mb-1">Window starts {utcDate(usage.period_start)}.</p>
    <p className="small text-secondary-emphasis mb-0">Resets {utcDate(usage.period_end)}. Plan changes preserve consumed usage.</p>
  </section>;
}
