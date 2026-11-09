import { Resource } from '../components/Resource';
import { UsageSummary } from '../components/UsageSummary';
import { utcDate, type Decision, type ExportEvent, type Usage } from '../reports';

export function UsagePage({ organizationId }: { organizationId: number }) {
  return <Resource<{ usage: Usage; exportAccess: Decision; events: ExportEvent[] }> path={`/api/organizations/${organizationId}/usage`}>{({ usage, exportAccess, events }) => <section aria-labelledby="usage-title">
    <p className="eyebrow">ORGANIZATION USAGE · {usage.organization_name}</p><h1 className="h2" id="usage-title">Export usage</h1>
    <p><a href={`/organizations/${organizationId}/reports`}>Open reports</a> · <a href={`/organizations/${organizationId}`}>Organization details</a></p>
    <UsageSummary usage={usage} />
    <p className={exportAccess.allowed ? 'text-success-emphasis' : 'text-warning-emphasis'}>{exportAccess.explanation}</p>
    <h2 className="h4">Recent exports</h2><p className="text-secondary-emphasis">The 50 most recent successful exports across UTC monthly windows. Downloading a saved result consumes no additional allowance.</p>
    {events.length ? <div className="card p-3 table-responsive"><table className="table mb-0"><caption>Counted exports for {usage.organization_name}</caption><thead><tr><th scope="col">Export</th><th scope="col">Report</th><th scope="col">Actor</th><th scope="col">Generated</th><th scope="col">UTC month</th><th scope="col">Units</th><th scope="col">Result</th></tr></thead><tbody>{events.map((event) => <tr key={event.id}><th scope="row">#{event.id}</th><td>{event.report_title}</td><td>{event.actor}</td><td><time dateTime={event.created_at}>{utcDate(event.created_at)}</time></td><td>{event.period_start.slice(0, 7)}</td><td>{event.quantity}</td><td>{event.downloadable ? <a href={`/api/organizations/${organizationId}/exports/${event.id}`}>Download CSV</a> : 'Saved CSV unavailable'}</td></tr>)}</tbody></table></div> : <p role="status">No CSV exports have been generated for this organization.</p>}
  </section>}</Resource>;
}
