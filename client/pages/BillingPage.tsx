import { useState, type FormEvent } from 'react';
import { api } from '../auth';
import type { BillingData, PlanPreview } from '../billing';
import { Resource } from '../components/Resource';
import { UsageSummary } from '../components/UsageSummary';
import { money } from '../management';

export function BillingPage({ csrfToken }: { csrfToken: string }) {
  const [generation, setGeneration] = useState(0);
  const [message, setMessage] = useState('');
  return <section aria-labelledby="billing-title">
    <p className="eyebrow">CUSTOMER WORKSPACE</p><h1 id="billing-title" className="h2">Billing</h1>
    <p className="alert alert-info">Demonstration subscriptions only. Prices are informational in USD. No payment is collected.</p>
    {message && <p className="alert alert-success" role="status">{message}</p>}
    <Resource<BillingData> key={generation} path="/api/billing">{(data) => <BillingWorkspace data={data} csrfToken={csrfToken} onChanged={(text) => { setMessage(text); setGeneration((value) => value + 1); }} />}</Resource>
  </section>;
}

function BillingWorkspace({ data, csrfToken, onChanged }: { data: BillingData; csrfToken: string; onChanged: (message: string) => void }) {
  const [selectedId, setSelectedId] = useState('');
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function post<T>(path: string, body: unknown) {
    return api<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify(body) });
  }
  async function previewChange(event: FormEvent) {
    event.preventDefault();
    setPending(true); setError(''); setPreview(null);
    try { setPreview(await post<PlanPreview>('/api/billing/preview', { versionId: Number(selectedId) })); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not preview this plan.'); }
    finally { setPending(false); }
  }
  async function confirmChange() {
    if (!preview || !preview.changed || pending) return;
    setPending(true); setError('');
    try {
      const result = await post<{ message: string }>('/api/billing/change', { versionId: preview.target.id, confirmationToken: preview.confirmationToken, confirmed: true });
      onChanged(result.message);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not change this plan.');
      setPreview(null);
    } finally { setPending(false); }
  }
  const { current, usage, organization, plans } = data;
  return <>
    <div className="card p-4 mt-4"><h2 className="h4">{organization.name} subscription</h2>
      <dl className="row mb-0"><dt className="col-sm-4">Assigned plan</dt><dd className="col-sm-8" data-testid="billing-current-plan">{current.display_name ?? 'Unassigned'}{current.version_number ? ` · v${current.version_number}` : ''}</dd>
        <dt className="col-sm-4">Status</dt><dd className="col-sm-8">{current.status ?? 'Unassigned'}</dd>
        <dt className="col-sm-4">Informational monthly price</dt><dd className="col-sm-8">{current.monthly_price_cents === null ? 'Unassigned' : money(current.monthly_price_cents)}</dd>
        <dt className="col-sm-4">Included features</dt><dd className="col-sm-8">{current.features.map((feature) => feature.name).join(', ') || 'None'}</dd>
      </dl>
    </div>
    <UsageSummary usage={usage} />
    <form className="card p-4 mb-4" onSubmit={(event) => { void previewChange(event); }} aria-label="Demonstration plan change">
      <h2 className="h4">Change your demonstration plan</h2>
      <p>Upgrade, downgrade, or return to Free. A confirmed change takes effect immediately and keeps exports already used this UTC month. Returning to Free keeps your account and data.</p>
      {error && <p className="alert alert-danger" role="alert">{error} <a href="/billing">Reload Billing</a></p>}
      <fieldset disabled={pending || !plans.length}><label className="form-label" htmlFor="billing-plan">New published plan</label>
        <select className="form-select mb-3" id="billing-plan" value={selectedId} onChange={(event) => { setSelectedId(event.target.value); setPreview(null); setError(''); }} required>
          <option value="">Choose a plan</option>{plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.display_name} · v{plan.version_number} · {money(plan.monthly_price_cents)} / month · {plan.export_limit} exports</option>)}
        </select><button className="btn btn-primary" type="submit" disabled={!selectedId}>{pending ? 'Working…' : 'Preview plan change'}</button>
      </fieldset>{!plans.length && <p role="status">No published plans are currently available.</p>}
    </form>
    {preview && <section className="card p-4 mb-4" aria-labelledby="plan-preview-title">
      <h2 id="plan-preview-title" className="h4">{preview.kind} preview</h2><p>{preview.explanation}</p>
      <div className="table-responsive"><table className="table"><caption>Current and proposed subscription</caption><thead><tr><th scope="col">Setting</th><th scope="col">Current</th><th scope="col">After confirmation</th></tr></thead>
        <tbody><tr><th scope="row">Plan</th><td>{preview.current.display_name ?? 'Unassigned'} · v{preview.current.version_number ?? '—'}</td><td>{preview.target.display_name} · v{preview.target.version_number}</td></tr>
          <tr><th scope="row">Status</th><td>{preview.current.status ?? 'Unassigned'}</td><td>Active</td></tr>
          <tr><th scope="row">Monthly price (informational)</th><td>{preview.current.monthly_price_cents === null ? 'Unassigned' : money(preview.current.monthly_price_cents)}</td><td>{money(preview.target.monthly_price_cents)}</td></tr>
          <tr><th scope="row">Exports per UTC month</th><td>{preview.current.export_limit ?? 0}</td><td>{preview.target.export_limit}</td></tr>
          <tr><th scope="row">Already used</th><td>{preview.usage.used}</td><td>{preview.usage.used} (preserved)</td></tr>
          <tr><th scope="row">Remaining exports</th><td>{Math.max(0, (preview.current.export_limit ?? 0) - preview.usage.used)}</td><td>{preview.usage.remaining}</td></tr>
        </tbody></table></div>
      <h3 className="h5">Feature access after confirmation</h3><ul>{Object.values(preview.access).map((decision) => <li key={decision.feature}><strong>{decision.allowed ? 'Allowed' : 'Denied'}:</strong> {decision.explanation}</li>)}</ul>
      <p className="small text-secondary-emphasis">Usage and access are checked again when you confirm. Existing subscriptions stay on their assigned version until an explicit change.</p>
      {preview.changed && <div className="d-flex flex-wrap gap-3"><button className="btn btn-primary" type="button" disabled={pending} onClick={() => { void confirmChange(); }}>{pending ? 'Confirming…' : 'Confirm demonstration change'}</button><button className="btn btn-outline-light" type="button" disabled={pending} onClick={() => setPreview(null)}>Cancel preview</button></div>}
    </section>}
    <div className="d-flex flex-wrap gap-3"><a className="btn btn-outline-light" href="/reports">Check report access</a><a className="btn btn-outline-light" href="/usage">View usage and saved exports</a><a className="btn btn-outline-light" href="/organization">View organization activity</a></div>
  </>;
}
