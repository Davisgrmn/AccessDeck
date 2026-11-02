import { useState, type FormEvent } from 'react';
import { Resource } from '../components/Resource';
import { useMutation, versionPath, type Feature, type Version } from '../management';

export function PlanBuilderPage({ planId, versionId, csrfToken }: { planId?: number; versionId?: number; csrfToken: string }) {
  if (!planId || !versionId) return <Resource<{ features: Feature[] }> path="/api/manager/features">{({ features }) => <Builder features={features} csrfToken={csrfToken} />}</Resource>;
  return <Resource<{ features: Feature[]; version: Version }> path={`/api/manager/plans/${planId}/versions/${versionId}`}>{({ features, version }) => <Builder features={features} initial={version} csrfToken={csrfToken} />}</Resource>;
}

function Builder({ features, initial, csrfToken }: { features: Feature[]; initial?: Version; csrfToken: string }) {
  const { pending, error, mutate } = useMutation(csrfToken);
  const [revision, setRevision] = useState(initial?.revision ?? 1);
  const [selected, setSelected] = useState(features.filter((feature) => feature.enabled).map((feature) => feature.id));
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState('');
  const published = initial?.status === 'published';
  const readonly = Boolean(published || initial?.archived_at);
  const apiPath = initial ? `/api/manager/plans/${initial.plan_id}/versions/${initial.id}` : '/api/manager/plans';
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = { name: form.get('name'), description: form.get('description'), monthly_price_cents: Math.round(Number(form.get('price')) * 100), export_limit: Number(form.get('quota')), featureIds: selected, revision };
    setNotice('');
    if (!initial) {
      void mutate<{ planId: number; versionId: number }>(apiPath, 'POST', input, (result) => window.location.assign(versionPath(result.planId, result.versionId)));
    } else {
      void mutate<{ version: Version }>(apiPath, 'PUT', input, ({ version }) => { setRevision(version.revision); setDirty(false); setNotice('Draft saved. It is ready to publish.'); });
    }
  }
  return <section className="editor-panel mx-auto" aria-labelledby="builder-title">
    <p><a href="/plans">← All plans</a></p><p className="eyebrow">PRODUCT MANAGER · PLAN BUILDER</p>
    <h1 id="builder-title" className="h2">{initial ? `${published ? 'Published' : 'Draft'} version ${initial.version_number}` : 'Create a plan'}</h1>
    {published && <div className="alert alert-info">This published version is fixed. Create a new draft from Plans to change its settings.</div>}
    {initial?.archived_at && <div className="alert alert-warning">This plan is archived. Restore it on the Plans page before making changes.</div>}
    {error && <div className="alert alert-danger" role="alert">{error}</div>}{notice && <div className="alert alert-success" role="status">{notice}</div>}
    <form className="card p-4" onSubmit={save} onChange={() => { setDirty(true); setNotice(''); }}>
      <fieldset disabled={pending || readonly}>
        <div className="mb-3"><label className="form-label" htmlFor="plan-name">Plan name</label><input className="form-control" id="plan-name" name="name" defaultValue={initial?.display_name} maxLength={80} required /></div>
        <div className="mb-3"><label className="form-label" htmlFor="plan-description">Description</label><textarea className="form-control" id="plan-description" name="description" defaultValue={initial?.description} maxLength={1000} rows={3} /></div>
        <div className="row g-3 mb-4"><div className="col-sm-6"><label className="form-label" htmlFor="plan-price">Monthly price (USD)</label><input className="form-control" id="plan-price" name="price" type="number" min="0" max="1000000" step="0.01" defaultValue={initial ? (initial.monthly_price_cents / 100).toFixed(2) : '0.00'} required /></div>
          <div className="col-sm-6"><label className="form-label" htmlFor="plan-quota">CSV exports per UTC month</label><input className="form-control" id="plan-quota" name="quota" type="number" min="0" max="1000000" step="1" defaultValue={initial?.export_limit ?? 0} required /></div></div>
        <fieldset className="mb-4"><legend className="h5">Included features</legend><p className="small text-secondary-emphasis">Choose the features included in this version. Remove archived features before publishing.</p>
          {features.map((feature) => <div className="form-check mb-2" key={feature.id}><input className="form-check-input" id={`feature-${feature.id}`} type="checkbox" checked={selected.includes(feature.id)} disabled={Boolean(feature.archived_at) && !selected.includes(feature.id)} onChange={(event) => setSelected((values) => event.target.checked ? [...values, feature.id] : values.filter((value) => value !== feature.id))} />
            <label className="form-check-label" htmlFor={`feature-${feature.id}`}>{feature.name}{feature.archived_at ? ' (archived)' : ''}<span className="d-block small text-secondary-emphasis">{feature.description}</span></label></div>)}
          {!features.length && <p>No features yet. <a href="/features">Create a feature</a>.</p>}
        </fieldset>
        {!readonly && <button className="btn btn-primary" type="submit">{pending ? 'Saving…' : initial ? 'Save draft' : 'Create draft'}</button>}
      </fieldset>
    </form>
    {initial && !published && <div className="d-flex flex-wrap gap-3 mt-4">
      {!initial.archived_at && <button className="btn btn-success" disabled={pending || dirty} onClick={() => {
        if (window.confirm('Publish this saved draft? Its price, allowance, and included features will be fixed. Existing subscriptions keep their assigned versions.')) void mutate(apiPath + '/publish', 'POST', { revision }, () => window.location.assign('/plans'));
      }}>Publish version</button>}
      <button className="btn btn-outline-danger" disabled={pending} onClick={() => { if (window.confirm('Delete this draft? Published versions will be retained.')) void mutate(apiPath, 'DELETE', { revision }, () => window.location.assign('/plans')); }}>Delete draft</button>
      {dirty && <p className="small text-secondary-emphasis mb-0 align-self-center">Save your changes before publishing.</p>}
    </div>}
  </section>;
}
