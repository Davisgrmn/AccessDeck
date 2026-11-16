import { activityDescription, type ActivityEntry } from '../activity';
import { utcDate } from '../reports';

export function ActivityList({ entries, manager = false }: { entries: ActivityEntry[]; manager?: boolean }) {
  return entries.length ? <ul className="list-unstyled mb-0">{entries.map((entry) => <li className="border-bottom py-3" key={entry.id}>
    <div className="d-flex flex-wrap gap-2 align-items-center mb-2"><span className={`badge ${entry.outcome === 'denied' ? 'text-bg-warning' : 'text-bg-success'}`}>{entry.outcome}</span><span className="small">{entry.action}</span></div>
    <p className="mb-1">{activityDescription(entry)}</p>
    <p className="small text-secondary-emphasis mb-1">{entry.actor} · <time dateTime={entry.created_at}>{utcDate(entry.created_at)}</time></p>
    <p className="small text-secondary-emphasis mb-0">{manager && entry.organization_id ? <a href={`/organizations/${entry.organization_id}`}>{entry.organization_name}</a> : entry.organization_name ?? 'Product configuration'} · {entry.target_type.replaceAll('_', ' ')} #{entry.target_id}</p>
  </li>)}</ul> : <p className="mb-0" role="status">No activity has been recorded.</p>;
}
