import { Resource } from '../components/Resource';
import { useState, type FormEvent } from 'react';
import type { AuthUser } from '../auth';
import { money, useMutation } from '../management';
import { AccessCheck } from '../components/AccessCheck';
import type { Decision } from '../reports';

type Workspace = {
  organization: { id: number; name: string; plan_name: string | null; plan_version_id: number | null; version_number: number | null; status: string | null; monthly_price_cents: number | null; export_limit: number | null; used_count: number; period_end: string; plan_archived_at: string | null };
  reports: { id: number; title: string; sample_data: { label: string; value: number }[] }[];
  features: { key: string; name: string }[];
  activity: { id: number; action: string; actor: string; created_at: string; details: { before?: unknown; after?: unknown; explanation?: string } }[];
  reportAccess: Decision;
};

export function OrganizationPage({ organizationId, user, csrfToken }: { organizationId: number; user: AuthUser; csrfToken: string }) {
  const [generation, setGeneration] = useState(0);
  const reload = () => setGeneration((value) => value + 1);
  return (
    <Resource<Workspace> key={`${organizationId}-${generation}`} path={`/api/organizations/${organizationId}`}>
      {({ organization, reports, features, activity, reportAccess }) => (
        <section aria-labelledby="organization-title">
          <p className="eyebrow">ORGANIZATION WORKSPACE · ID {organization.id}</p>
          <h1 id="organization-title" className="h2">{organization.name}</h1>
          {user.role === 'product_manager' && <p><a href="/manage">← Customer search</a></p>}
          <div className="d-flex flex-wrap gap-3 mt-3"><a className="btn btn-primary" href={`/organizations/${organizationId}/reports`}>Open reports</a><a className="btn btn-outline-light" href={`/organizations/${organizationId}/usage`}>View usage and saved exports</a>{user.role === 'product_manager' ? <a className="btn btn-outline-light" href={`/events?organizationId=${organizationId}`}>Search organization activity</a> : <a className="btn btn-outline-light" href="/billing">Manage demonstration plan</a>}</div>
          <div className="card p-4 my-4">
            <h2 className="h4">Subscription</h2>
            <dl className="row mb-0">
              <dt className="col-sm-4">Assigned plan</dt><dd className="col-sm-8">{organization.plan_name ?? 'Unassigned'}</dd>
              <dt className="col-sm-4">Published version</dt><dd className="col-sm-8">{organization.version_number ? `v${organization.version_number}` : 'Unassigned'}{organization.plan_archived_at ? ' · Plan archived' : ''}</dd>
              <dt className="col-sm-4">Status</dt><dd className="col-sm-8">{organization.status ?? 'Unassigned'}</dd>
              <dt className="col-sm-4">Monthly price</dt><dd className="col-sm-8">{organization.monthly_price_cents === null ? 'Unassigned' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(organization.monthly_price_cents / 100)} (demonstration)</dd>
              <dt className="col-sm-4">CSV usage this UTC month</dt><dd className="col-sm-8">{organization.used_count} / {organization.export_limit ?? 'Unassigned'}</dd>
              <dt className="col-sm-4">Remaining allowance</dt><dd className="col-sm-8">{Math.max(0, (organization.export_limit ?? 0) - organization.used_count)}</dd>
              <dt className="col-sm-4">Next UTC window</dt><dd className="col-sm-8">{new Date(organization.period_end).toISOString().slice(0, 10)} at 00:00 UTC</dd>
              <dt className="col-sm-4">Included features</dt><dd className="col-sm-8">{features.map((feature) => feature.name).join(', ') || 'None'}</dd>
            </dl>
          </div>
          {user.role === 'product_manager' && <div className="row g-4 mb-4"><div className="col-lg-8"><Resource<{ versions: Assignable[] }> path="/api/manager/assignable-versions">{({ versions }) => <Assignment versions={versions} organization={organization} csrfToken={csrfToken} reload={reload} />}</Resource></div><div className="col-lg-4"><Profile organization={organization} csrfToken={csrfToken} reload={reload} /></div></div>}
          {user.role === 'product_manager' && <AccessCheck organizationId={organizationId} csrfToken={csrfToken} />}
          <section className="card p-4 mb-4" aria-labelledby="activity-title"><h2 className="h4" id="activity-title">Recent activity</h2>
            {activity.length ? <ul className="list-unstyled mb-0">{activity.map((entry) => <li className="border-bottom py-3" key={entry.id}><p className="mb-1">{activityText(entry)}</p><p className="small text-secondary-emphasis mb-0">{entry.actor} · <time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString('en-US', { timeZone: 'UTC' })} UTC</time></p></li>)}</ul> : <p className="mb-0">No activity has been recorded for this organization.</p>}
          </section>
          <h2 className="h4">Organization reports</h2>
          <p className="text-secondary-emphasis">Fictional report previews belonging to this organization.</p>
          {!reportAccess.allowed ? <div className="alert alert-warning" role="alert">{reportAccess.explanation}</div> : reports.length ? <div className="row g-3">{reports.map((report) => (
            <div className="col-lg-6" key={report.id}><div className="card p-4 h-100">
              <h3 className="h5">{report.title}</h3>
              <div className="table-responsive"><table className="table mb-0">
                <caption className="visually-hidden">{report.title}</caption>
                <thead><tr><th scope="col">Metric</th><th scope="col" className="text-end">Sample value</th></tr></thead>
                <tbody>{report.sample_data.map((row) => <tr key={row.label}><th scope="row" className="fw-normal">{row.label}</th><td className="text-end">{row.value}</td></tr>)}</tbody>
              </table></div>
            </div></div>
          ))}</div> : <p role="status">This organization has no reports yet.</p>}
        </section>
      )}
    </Resource>
  );
}

type Assignable = { id: number; display_name: string; version_number: number; monthly_price_cents: number; export_limit: number };
function Assignment({ versions, organization, csrfToken, reload }: { versions: Assignable[]; organization: Workspace['organization']; csrfToken: string; reload: () => void }) {
  const { pending, error, mutate } = useMutation(csrfToken);
  const [selectedId, setSelectedId] = useState(String(organization.plan_version_id ?? ''));
  const selected = versions.find((version) => String(version.id) === selectedId);
  function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!selected || !window.confirm(`Assign ${selected.display_name} v${selected.version_number} to ${organization.name}? This is a demonstration; no payment is collected. Current monthly usage is preserved.`)) return;
    void mutate(`/api/manager/organizations/${organization.id}/subscription`, 'POST', { versionId: selected.id, status: data.get('status') }, reload);
  }
  return <form className="card p-4 h-100" onSubmit={assign} aria-label="Assign demonstration plan"><h2 className="h4">Assign a demonstration plan</h2><p className="small text-secondary-emphasis">Changes apply immediately and preserve this month's consumed usage. No payment is collected.</p>
    {error && <div className="alert alert-danger" role="alert">{error}</div>}<fieldset disabled={pending}>
      <label className="form-label" htmlFor="assignment-version">Published plan version</label><select className="form-select mb-3" id="assignment-version" value={selectedId} onChange={(event) => setSelectedId(event.target.value)} required><option value="">Choose a published version</option>{organization.plan_version_id && !versions.some((version) => version.id === organization.plan_version_id) && <option value={organization.plan_version_id} disabled>Current archived plan</option>}{versions.map((version) => <option key={version.id} value={version.id}>{version.display_name} · v{version.version_number} · {money(version.monthly_price_cents)} · {version.export_limit} exports</option>)}</select>
      <label className="form-label" htmlFor="assignment-status">Subscription status</label><select className="form-select mb-3" id="assignment-status" name="status" defaultValue={organization.status ?? 'active'}><option value="active">Active</option><option value="paused">Paused</option><option value="canceled">Canceled</option></select>
      <button className="btn btn-primary" disabled={!selected} type="submit">{pending ? 'Assigning…' : 'Confirm demo assignment'}</button>
    </fieldset>{!versions.length && <p className="mt-3 mb-0">Publish an active plan on <a href="/plans">Plans</a> first.</p>}
  </form>;
}

function Profile({ organization, csrfToken, reload }: { organization: Workspace['organization']; csrfToken: string; reload: () => void }) {
  const { pending, error, mutate } = useMutation(csrfToken);
  function save(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const data = new FormData(event.currentTarget); void mutate(`/api/manager/organizations/${organization.id}`, 'PUT', { name: data.get('name') }, reload); }
  return <form className="card p-4 h-100" onSubmit={save} aria-label="Organization profile"><h2 className="h4">Organization profile</h2>{error && <div className="alert alert-danger" role="alert">{error}</div>}<fieldset disabled={pending}><label className="form-label" htmlFor="profile-name">Organization name</label><input className="form-control mb-3" id="profile-name" name="name" maxLength={100} defaultValue={organization.name} required /><button className="btn btn-outline-light" type="submit">Save profile</button></fieldset></form>;
}

function activityText(entry: Workspace['activity'][number]) {
  if (entry.details.explanation) return entry.details.explanation;
  if (entry.action === 'subscription.changed') {
    const after = entry.details.after as { display_name: string; version_number: number; status: string };
    return `Demonstration subscription assigned to ${after.display_name} v${after.version_number} (${after.status}).`;
  }
  if (entry.action === 'organization.updated') return `Organization name changed from ${entry.details.before} to ${entry.details.after}.`;
  return entry.action.replaceAll('.', ' ');
}
