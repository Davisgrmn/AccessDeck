import { useState, type FormEvent } from 'react';
import { useMutation } from '../management';
import type { Decision } from '../reports';

export function AccessCheck({ organizationId, csrfToken }: { organizationId: number; csrfToken: string }) {
  const { pending, error, mutate } = useMutation(csrfToken);
  const [decision, setDecision] = useState<Decision | null>(null);
  function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void mutate<{ decision: Decision }>(`/api/organizations/${organizationId}/access-check`, 'POST', { feature: data.get('feature') }, (result) => setDecision(result.decision));
  }
  return <section className="card p-4 mb-4" aria-labelledby="access-check-title"><h2 className="h4" id="access-check-title">Explain feature access</h2>
    <p className="text-secondary-emphasis">Check this organization's assigned version, subscription status, and remaining allowance. This check consumes no exports.</p>
    <form onSubmit={check}><fieldset disabled={pending}><label className="form-label" htmlFor="access-feature">Feature to check</label><div className="d-flex flex-wrap gap-3"><select id="access-feature" name="feature" className="form-select access-feature-select"><option value="view_reports">View reports</option><option value="expanded_summary">Expanded summary</option><option value="export_csv">CSV export</option></select><button className="btn btn-primary" type="submit">{pending ? 'Checking…' : 'Check access'}</button></div></fieldset></form>
    {error && <div className="alert alert-danger mt-3 mb-0" role="alert">{error}</div>}
    {decision && <div className={`alert ${decision.allowed ? 'alert-success' : 'alert-warning'} mt-3 mb-0`} role="status"><strong>{decision.allowed ? 'Allowed' : 'Denied'}.</strong> {decision.explanation}</div>}
  </section>;
}
