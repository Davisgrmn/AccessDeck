import { useState } from 'react';
import type { AuthUser } from '../auth';
import { Resource } from '../components/Resource';
import { money, useMutation, versionPath, type Plan } from '../management';

export function PlansPage({ user, csrfToken }: { user: AuthUser | null; csrfToken: string }) {
  const [generation, setGeneration] = useState(0);
  if (user?.role !== 'product_manager') return <CustomerPlans user={user} />;
  return <section aria-labelledby="plans-title">
    <div className="d-flex flex-wrap gap-3 align-items-center justify-content-between mb-4"><div><p className="eyebrow">PRODUCT MANAGER</p><h1 id="plans-title" className="h2">Plans and versions</h1></div><a className="btn btn-primary" href="/plans/new">Create plan</a></div>
    <p className="text-secondary-emphasis">Edit drafts, then publish fixed versions. Existing subscriptions keep their assigned version. New drafts copy active features.</p>
    <Resource<{ plans: Plan[] }> key={generation} path="/api/manager/plans">{({ plans }) => plans.length ? <div className="d-grid gap-4">{plans.map((plan) => <ManagerPlan key={plan.id} plan={plan} csrfToken={csrfToken} reload={() => setGeneration((value) => value + 1)} />)}</div> : <p role="status">No plans yet. Create your first draft.</p>}</Resource>
  </section>;
}

function ManagerPlan({ plan, csrfToken, reload }: { plan: Plan; csrfToken: string; reload: () => void }) {
  const { pending, error, mutate } = useMutation(csrfToken);
  const hasDraft = plan.versions.some((version) => version.status === 'draft');
  const published = plan.versions.find((version) => version.status === 'published');
  return <article className="card p-4" aria-label={`${plan.name} plan`}>
    <div className="d-flex flex-wrap gap-3 align-items-start justify-content-between">
      <div><h2 className="h4">{plan.name} {plan.archived_at && <span className="badge text-bg-secondary fs-6">Archived</span>}</h2><p className="text-secondary-emphasis">{plan.description}</p></div>
      <div className="d-flex flex-wrap gap-2">
        {published && !hasDraft && !plan.archived_at && <button className="btn btn-primary btn-sm" disabled={pending} onClick={() => { void mutate<{ planId: number; versionId: number }>(`/api/manager/plans/${plan.id}/drafts`, 'POST', { baseVersionId: published.id }, (result) => window.location.assign(versionPath(result.planId, result.versionId))); }}>New draft version</button>}
        {plan.seed_key !== 'free' && <button className="btn btn-outline-light btn-sm" disabled={pending} onClick={() => {
          if (window.confirm(plan.archived_at ? `Restore ${plan.name}?` : `Archive ${plan.name}? Existing customers keep their assigned version.`)) void mutate(`/api/manager/plans/${plan.id}/archive`, 'POST', { archived: !plan.archived_at }, reload);
        }}>{plan.archived_at ? 'Restore plan' : 'Archive plan'}</button>}
        {!published && !plan.seed_key && <button className="btn btn-outline-danger btn-sm" disabled={pending} onClick={() => { if (window.confirm(`Delete ${plan.name} and its draft?`)) void mutate(`/api/manager/plans/${plan.id}`, 'DELETE', {}, reload); }}>Delete draft plan</button>}
      </div>
    </div>
    {error && <div className="alert alert-danger" role="alert">{error}</div>}
    <div className="table-responsive"><table className="table mb-0"><caption>Version history for {plan.name}</caption><thead><tr><th scope="col">Version</th><th scope="col">State</th><th scope="col">Monthly price</th><th scope="col">Exports / month</th><th scope="col">Included features</th><th scope="col">Action</th></tr></thead>
      <tbody>{plan.versions.map((version) => <tr key={version.id}><th scope="row">v{version.version_number} · {version.display_name}</th><td>{version.status}</td><td>{money(version.monthly_price_cents)}</td><td>{version.export_limit}</td><td>{version.features.map((feature) => feature.name).join(', ') || 'None'}</td><td><a href={versionPath(plan.id, version.id)}>{version.status === 'draft' ? 'Edit draft' : 'View version'}</a></td></tr>)}</tbody>
    </table></div>
  </article>;
}

type CatalogPlan = { name: string; description: string; plan_id: number; version_id: number; version_number: number; monthly_price_cents: number; export_limit: number; features: { key: string; name: string }[] };
function CustomerPlans({ user }: { user: AuthUser | null }) {
  const cards = (plans: CatalogPlan[], assigned?: { plan_id: number; version_number: number }) => <div className="row g-4">{plans.map((plan) => <div className="col-lg-4" key={plan.plan_id}><article className="card p-4 h-100">
    <h2 className="h4">{plan.name}</h2>{assigned?.plan_id === plan.plan_id && <p className="badge text-bg-secondary align-self-start">Your plan · assigned v{assigned.version_number}</p>}
    <p className="text-secondary-emphasis">{plan.description}</p><p className="h3">{money(plan.monthly_price_cents)}<span className="fs-6"> / month</span></p>
    <p>Latest published version: v{plan.version_number}</p><p>{plan.export_limit} CSV exports / UTC month</p><ul>{plan.features.map((feature) => <li key={feature.key}>{feature.name}</li>)}</ul>
  </article></div>)}</div>;
  return <section aria-labelledby="plans-title"><p className="eyebrow">DEMONSTRATION SUBSCRIPTIONS</p><h1 id="plans-title" className="h2">Plans</h1><p className="text-secondary-emphasis">Compare the latest published versions. Prices are informational; no payment is collected.</p>
    {user && <p><a href="/organization">View your assigned version and subscription</a> · <a href="/billing">Preview a demonstration plan change</a></p>}
    <Resource<{ plans: CatalogPlan[] }> path="/api/plans">{({ plans }) => !plans.length ? <p role="status">No published plans are available.</p> : user?.organization_id ? <Resource<{ organization: { plan_id: number; version_number: number } }> path={`/api/organizations/${user.organization_id}`}>{({ organization }) => cards(plans, organization)}</Resource> : cards(plans)}</Resource>
  </section>;
}

