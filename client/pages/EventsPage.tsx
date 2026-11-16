import type { ActivityEntry } from '../activity';
import { activityDescription } from '../activity';
import { Resource } from '../components/Resource';
import { utcDate } from '../reports';

type History = { events: ActivityEntry[]; total: number; page: number; pageSize: number; actions: string[]; organizations: { id: number; name: string }[] };

export function EventsPage() {
  const query = new URLSearchParams(window.location.search);
  function pageLink(page: number) { const next = new URLSearchParams(query); next.set('page', String(page)); return '/events?' + next; }
  return <section aria-labelledby="events-title">
    <p className="eyebrow">PRODUCT MANAGER</p><h1 id="events-title" className="h2">Event history</h1>
    <p className="text-secondary-emphasis">Actual configuration changes, feature-access decisions, and export activity. All dates and times use UTC.</p>
    <p><a href="/events">Clear filters</a></p>
    <Resource<History> path={'/api/events?' + query}>{({ events, total, page, pageSize, actions, organizations }) => <>
      <form className="card p-4 my-4" action="/events" method="get" aria-label="Event history filters"><div className="row g-3">
        <div className="col-md-6"><label className="form-label" htmlFor="event-search">Search activity</label><input className="form-control" id="event-search" name="q" maxLength={100} defaultValue={query.get('q') ?? ''} placeholder="Actor, record, or explanation" /></div>
        <div className="col-md-6"><label className="form-label" htmlFor="event-organization">Organization</label><select className="form-select" id="event-organization" name="organizationId" defaultValue={query.get('organizationId') ?? ''}><option value="">All organizations and product configuration</option>{organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}</select></div>
        <div className="col-md-4"><label className="form-label" htmlFor="event-action">Action</label><select className="form-select" id="event-action" name="action" defaultValue={query.get('action') ?? ''}><option value="">All actions</option>{query.get('action') && !actions.includes(query.get('action')!) && <option value={query.get('action')!}>{query.get('action')}</option>}{actions.map((action) => <option key={action} value={action}>{action}</option>)}</select></div>
        <div className="col-md-4"><label className="form-label" htmlFor="event-outcome">Outcome</label><select className="form-select" id="event-outcome" name="outcome" defaultValue={query.get('outcome') ?? ''}><option value="">All outcomes</option><option value="allowed">Allowed</option><option value="denied">Denied</option><option value="succeeded">Succeeded</option></select></div>
        <div className="col-md-4"><label className="form-label" htmlFor="event-page-size">Per page</label><select className="form-select" id="event-page-size" name="pageSize" defaultValue={String(pageSize)}>{[5, 10, 20, 50].map((size) => <option key={size} value={size}>{size}</option>)}</select></div>
        <div className="col-md-6"><label className="form-label" htmlFor="event-from">From date (UTC)</label><input className="form-control" type="date" id="event-from" name="from" defaultValue={query.get('from') ?? ''} /></div>
        <div className="col-md-6"><label className="form-label" htmlFor="event-to">Through date (UTC)</label><input className="form-control" type="date" id="event-to" name="to" defaultValue={query.get('to') ?? ''} /></div>
      </div><div className="mt-3"><button className="btn btn-primary" type="submit">Search events</button></div></form>
      <p role="status">{total} matching event{total === 1 ? '' : 's'} · Page {page} of {Math.max(1, Math.ceil(total / pageSize))}</p>
      {events.length ? <div className="card p-3 table-responsive"><table className="table mb-0"><caption>Application event history</caption><thead><tr><th scope="col">Time and actor</th><th scope="col">Organization</th><th scope="col">Action and outcome</th><th scope="col">Affected record and result</th></tr></thead><tbody>{events.map((entry) => <tr key={entry.id}>
        <td><time dateTime={entry.created_at}>{utcDate(entry.created_at)}</time><div>{entry.actor}{entry.actor_user_id ? ` (#${entry.actor_user_id})` : ''}</div></td>
        <td>{entry.organization_id ? <a href={`/organizations/${entry.organization_id}`}>{entry.organization_name}</a> : 'Product configuration'}</td>
        <td>{entry.action}<div className="mt-2"><span className={`badge ${entry.outcome === 'denied' ? 'text-bg-warning' : 'text-bg-success'}`}>{entry.outcome}</span></div></td>
        <td><p className="mb-1">{entry.target_type.replaceAll('_', ' ')} #{entry.target_id}</p><p className="mb-1">{activityDescription(entry)}</p><details><summary className="small">View event details</summary><pre className="small text-wrap mb-0 mt-2">{JSON.stringify(entry.details, null, 2)}</pre></details></td>
      </tr>)}</tbody></table></div> : <p role="status">No events match these filters. <a href="/events">Return to all activity</a>.</p>}
      <nav className="d-flex flex-wrap gap-3 mt-4" aria-label="Event results pagination">
        {page > 1 ? <a className="btn btn-outline-light" href={pageLink(page - 1)}>Previous page</a> : <span className="btn btn-outline-light disabled" aria-disabled="true">Previous page</span>}
        {page * pageSize < total ? <a className="btn btn-outline-light" href={pageLink(page + 1)}>Next page</a> : <span className="btn btn-outline-light disabled" aria-disabled="true">Next page</span>}
      </nav>
    </>}</Resource>
  </section>;
}
