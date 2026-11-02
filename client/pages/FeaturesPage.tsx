import { useState, type FormEvent } from 'react';
import { Resource } from '../components/Resource';
import { useMutation, type Feature } from '../management';

export function FeaturesPage({ csrfToken }: { csrfToken: string }) {
  const [generation, setGeneration] = useState(0);
  const reload = () => setGeneration((value) => value + 1);
  return <section aria-labelledby="features-title"><p className="eyebrow">PRODUCT MANAGER</p><h1 id="features-title" className="h2">Feature catalog</h1>
    <p className="text-secondary-emphasis">Manage feature definitions. Keys stay fixed once referenced. Archive referenced features to retain existing plan history.</p>
    <Resource<{ features: Feature[] }> path="/api/manager/features" key={generation}>{({ features }) => <>
      <FeatureForm csrfToken={csrfToken} reload={reload} />
      <div className="d-grid gap-3 mt-4">{features.map((feature) => <FeatureCard key={feature.id} feature={feature} csrfToken={csrfToken} reload={reload} />)}</div>
      {!features.length && <p role="status">No features yet.</p>}
    </>}</Resource>
  </section>;
}

function FeatureForm({ feature, csrfToken, reload }: { feature?: Feature; csrfToken: string; reload: () => void }) {
  const { pending, error, mutate } = useMutation(csrfToken);
  const prefix = feature ? `feature-${feature.id}` : 'new-feature';
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = { key: data.get('key'), name: data.get('name'), description: data.get('description'), revision: feature?.revision };
    void mutate('/api/manager/features' + (feature ? '/' + feature.id : ''), feature ? 'PUT' : 'POST', body, reload);
  }
  return <form className={feature ? 'mt-3' : 'card p-4 mt-4'} onSubmit={save} aria-label={feature ? `Edit ${feature.name}` : 'Create feature'}>
    {!feature && <h2 className="h4">Create a feature</h2>}{error && <div className="alert alert-danger" role="alert">{error}</div>}
    <fieldset disabled={pending}>
      <div className="row g-3 mb-3"><div className="col-md-6"><label className="form-label" htmlFor={`${prefix}-name`}>Feature name</label><input className="form-control" id={`${prefix}-name`} name="name" maxLength={80} defaultValue={feature?.name} required /></div>
        <div className="col-md-6"><label className="form-label" htmlFor={`${prefix}-key`}>Feature key</label><input className="form-control" id={`${prefix}-key`} name="key" maxLength={64} pattern="[a-z][a-z0-9_]*" defaultValue={feature?.key} readOnly={Boolean(feature && (feature.is_builtin || feature.references))} required aria-describedby={`${prefix}-key-help`} /><div className="form-text" id={`${prefix}-key-help`}>Lowercase letters, digits, underscores; start with a letter. Referenced keys are fixed.</div></div></div>
      <div className="mb-3"><label className="form-label" htmlFor={`${prefix}-description`}>Description</label><textarea className="form-control" id={`${prefix}-description`} name="description" maxLength={1000} defaultValue={feature?.description} rows={2} /></div>
      <button className="btn btn-primary btn-sm" type="submit">{pending ? 'Saving…' : feature ? 'Save feature' : 'Create feature'}</button>
    </fieldset>
  </form>;
}

function FeatureCard({ feature, csrfToken, reload }: { feature: Feature; csrfToken: string; reload: () => void }) {
  const { pending, error, mutate } = useMutation(csrfToken);
  return <article className="card p-4" aria-label={`${feature.name} feature`}>
    <h2 className="h4">{feature.name} {feature.archived_at && <span className="badge text-bg-secondary fs-6">Archived</span>}</h2>
    <p className="small text-secondary-emphasis">{feature.key} · {feature.references} plan-version references · {feature.published_references ? 'Published definition' : 'Draft definition'}{feature.is_builtin ? ' · Built-in capability' : ''}</p>
    {error && <div className="alert alert-danger" role="alert">{error}</div>}
    <details><summary>Edit definition</summary><FeatureForm feature={feature} csrfToken={csrfToken} reload={reload} /></details>
    <div className="d-flex flex-wrap gap-2 mt-3"><button className="btn btn-outline-light btn-sm" disabled={pending} onClick={() => {
      if (window.confirm(feature.archived_at ? `Restore ${feature.name}?` : `Archive ${feature.name}? Existing published versions retain their settings.`)) void mutate(`/api/manager/features/${feature.id}/archive`, 'POST', { revision: feature.revision, archived: !feature.archived_at }, reload);
    }}>{feature.archived_at ? 'Restore feature' : 'Archive feature'}</button>
      {!feature.references && !feature.is_builtin && <button className="btn btn-outline-danger btn-sm" disabled={pending} onClick={() => { if (window.confirm(`Delete the unused feature ${feature.name}?`)) void mutate(`/api/manager/features/${feature.id}`, 'DELETE', { revision: feature.revision }, reload); }}>Delete unused feature</button>}
    </div>
  </article>;
}
