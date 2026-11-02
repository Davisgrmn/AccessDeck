import { Resource } from '../components/Resource';

type Search = { organizations: { id: number; name: string; plan_name: string | null; version_number: number | null; status: string | null }[]; total: number; page: number; pageSize: number; plans: { id: number; name: string; archived_at: string | null }[] };

export function OrganizationsPage() {
  const query = new URLSearchParams(window.location.search);
  function pageLink(page: number) { const next = new URLSearchParams(query); next.set('page', String(page)); return '/manage?' + next; }
  return <section aria-labelledby="organizations-title">
    <p className="eyebrow">PRODUCT MANAGER</p><h1 id="organizations-title" className="h2">Customer search</h1>
    <p className="text-secondary-emphasis">Search organizations by name, assigned plan, and subscription status. Open a result to inspect its details or assign a demonstration plan.</p>
    <p><a href="/manage">Clear filters</a></p>
    <Resource<Search> path={'/api/manager/organizations?' + query}>{({ organizations, total, page, pageSize, plans }) => <>
      <form className="card p-4 my-4" action="/manage" method="get" aria-label="Customer search filters">
        <div className="row g-3"><div className="col-md-4"><label className="form-label" htmlFor="search-name">Organization name</label><input className="form-control" id="search-name" name="name" maxLength={100} defaultValue={query.get('name') ?? ''} /></div>
          <div className="col-md-3"><label className="form-label" htmlFor="search-plan">Assigned plan</label><select className="form-select" id="search-plan" name="planId" defaultValue={query.get('planId') ?? ''}><option value="">All plans</option>{plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}{plan.archived_at ? ' (archived)' : ''}</option>)}</select></div>
          <div className="col-md-3"><label className="form-label" htmlFor="search-status">Subscription status</label><select className="form-select" id="search-status" name="status" defaultValue={query.get('status') ?? ''}><option value="">All statuses</option><option value="active">Active</option><option value="paused">Paused</option><option value="canceled">Canceled</option><option value="unassigned">Unassigned</option></select></div>
          <div className="col-md-2"><label className="form-label" htmlFor="search-page-size">Per page</label><select className="form-select" id="search-page-size" name="pageSize" defaultValue={String(pageSize)}>{[2, 5, 10, 20, 50].map((size) => <option key={size} value={size}>{size}</option>)}</select></div>
        </div><div className="mt-3"><button className="btn btn-primary" type="submit">Search customers</button></div>
      </form>
      <p role="status">{total} matching organization{total === 1 ? '' : 's'} · Page {page} of {Math.max(1, Math.ceil(total / pageSize))}</p>
      {organizations.length ? <div className="card p-3 table-responsive"><table className="table mb-0"><caption>Customer search results</caption>
        <thead><tr><th scope="col">Organization</th><th scope="col">Assigned plan version</th><th scope="col">Status</th><th scope="col">Workspace</th></tr></thead>
        <tbody>{organizations.map((organization) => <tr key={organization.id}><th scope="row">{organization.name}</th><td>{organization.plan_name ? `${organization.plan_name} · v${organization.version_number}` : 'Unassigned'}</td><td>{organization.status ?? 'Unassigned'}</td><td><a href={`/organizations/${organization.id}`} aria-label={`View ${organization.name}`}>View organization</a></td></tr>)}</tbody>
      </table></div> : <p>No organizations match this page. <a href="/manage">Return to all customers</a>.</p>}
      <nav className="d-flex flex-wrap gap-3 mt-4" aria-label="Customer results pagination">
        {page > 1 ? <a className="btn btn-outline-light" href={pageLink(page - 1)}>Previous page</a> : <span className="btn btn-outline-light disabled" aria-disabled="true">Previous page</span>}
        {page * pageSize < total ? <a className="btn btn-outline-light" href={pageLink(page + 1)}>Next page</a> : <span className="btn btn-outline-light disabled" aria-disabled="true">Next page</span>}
      </nav>
    </>}</Resource>
  </section>;
}
