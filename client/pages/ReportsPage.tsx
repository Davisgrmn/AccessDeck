import { useEffect, useState } from 'react';
import { api, ApiError } from '../auth';
import { UsageSummary } from '../components/UsageSummary';
import { downloadCsv, exportRequestKey, utcDate, type Decision, type ExpandedSummary, type ExportResult, type Report, type ReportList } from '../reports';

type Attempt = { reportId: number; requestKey: string };
type Outcome = { ok: boolean; message: string; result?: ExportResult; attempt: Attempt };
function previousAttempt(organizationId: number): Attempt | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(`accessdeck-export-${organizationId}`) ?? 'null');
    return value && Number.isSafeInteger(value.reportId) && typeof value.requestKey === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(value.requestKey) ? value : null;
  } catch { return null; }
}

export function ReportsPage({ organizationId, csrfToken }: { organizationId: number; csrfToken: string }) {
  const base = `/api/organizations/${organizationId}`;
  const [data, setData] = useState<ReportList | null>(null);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [preview, setPreview] = useState<Report | null>(null);
  const [summary, setSummary] = useState<{ reportId: number; data: ExpandedSummary } | null>(null);
  const [summaryMessage, setSummaryMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [lastAttempt, setLastAttempt] = useState<Attempt | null>(() => previousAttempt(organizationId));
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const activeId = data?.reports.find((report) => report.id === selectedId)?.id ?? data?.reports[0]?.id;

  useEffect(() => {
    const controller = new AbortController();
    api<ReportList>(base + '/reports', { signal: controller.signal }).then(setData).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message ?? 'Could not load reports.');
    });
    return () => controller.abort();
  }, [base]);
  useEffect(() => {
    if (!activeId) return;
    const controller = new AbortController();
    api<{ report: Report }>(base + '/reports/' + activeId, { signal: controller.signal }).then((result) => setPreview(result.report)).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message ?? 'Could not load the report preview.');
    });
    return () => controller.abort();
  }, [base, activeId]);
  const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken };
  function remember(attempt: Attempt) {
    setLastAttempt(attempt);
    try { sessionStorage.setItem(`accessdeck-export-${organizationId}`, JSON.stringify(attempt)); } catch { /* Retries still work during this page visit. */ }
  }
  async function requestExport(attempt: Attempt): Promise<Outcome> {
    try {
      const result = await api<ExportResult>(base + '/exports', { method: 'POST', headers, body: JSON.stringify(attempt) });
      return { ok: true, attempt, result, message: result.replayed ? `Saved export #${result.export.id} returned. No additional usage was consumed.` : `Export #${result.export.id} generated. One export was consumed.` };
    } catch (failure) {
      return { ok: false, attempt, message: failure instanceof Error ? failure.message : 'Could not complete the export. Retry the same attempt to recover its result.' };
    }
  }
  async function exportReport(retry = false, concurrent = false) {
    if (retry ? !lastAttempt : !activeId) return;
    setPending(true); setError(''); setOutcomes([]);
    try {
      const attempt = retry ? lastAttempt! : { reportId: activeId!, requestKey: exportRequestKey() };
      const attempts = concurrent ? [attempt, { reportId: attempt.reportId, requestKey: exportRequestKey() }] : [attempt];
      remember(attempt);
      const results = await Promise.all(attempts.map(requestExport));
      setOutcomes(results);
      const completed = results.find((outcome) => outcome.ok);
      if (completed) remember(completed.attempt);
      if (!concurrent && completed?.result) downloadCsv(completed.result);
      setData(await api<ReportList>(base + '/reports'));
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The export request could not be completed. Please try again.'); }
    finally { setPending(false); }
  }
  async function showSummary() {
    if (!activeId) return;
    setPending(true); setSummaryMessage('');
    try {
      const result = await api<{ summary: ExpandedSummary }>(base + '/reports/' + activeId + '/summary', { method: 'POST', headers, body: '{}' });
      setSummary({ reportId: activeId, data: result.summary });
    } catch (failure) {
      setSummaryMessage(failure instanceof Error ? failure.message : 'Could not load the expanded summary.');
      if (failure instanceof ApiError && failure.body.decision) {
        setData((current) => current ? { ...current, summaryAccess: failure.body.decision as Decision } : current);
      }
    } finally { setPending(false); }
  }

  return <section aria-labelledby="reports-title"><p className="eyebrow">ORGANIZATION REPORTS{data ? ' · ' + data.usage.organization_name : ''}</p><h1 id="reports-title" className="h2">Demo reports</h1>
    <p className="text-secondary-emphasis">Fictional organization data. New CSV exports use your assigned plan's monthly allowance.</p>
    <p><a href={`/organizations/${organizationId}/usage`}>View usage and saved exports</a> · <a href={`/organizations/${organizationId}`}>Organization details</a></p>
    {error && <div className="alert alert-danger" role="alert">{error} <a className="alert-link" href={window.location.pathname}>Reload page</a></div>}
    {!data && !error && <p role="status">Loading your reports…</p>}
    {data && <>
      <UsageSummary usage={data.usage} />
      {!data.reportAccess.allowed ? <div className="alert alert-warning" role="alert">{data.reportAccess.explanation}</div> : !data.reports.length ? <p role="status">No reports are available for this organization.</p> : <div className="card p-4 mb-4">
        <label className="form-label" htmlFor="organization-report">Choose a report</label><select className="form-select mb-4" id="organization-report" value={activeId} disabled={pending} onChange={(event) => setSelectedId(Number(event.target.value))}>{data.reports.map((report) => <option key={report.id} value={report.id}>{report.title}</option>)}</select>
        {preview && preview.id === activeId ? <div className="table-responsive mb-4"><table className="table mb-0"><caption className="caption-top">{preview.title}</caption><thead><tr><th scope="col">Metric</th><th scope="col">Sample value</th></tr></thead><tbody>{preview.sample_data.map((row) => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.value}</td></tr>)}</tbody></table></div> : <p role="status">Loading the report preview…</p>}
        <div className="d-flex flex-wrap gap-3"><button className="btn btn-primary" disabled={pending || !data.exportAccess.allowed || preview?.id !== activeId} onClick={() => { void exportReport(); }}>Export CSV</button><button className="btn btn-outline-light" disabled={pending || !data.summaryAccess.allowed} onClick={() => { void showSummary(); }}>Show expanded summary</button></div>
        <p className="small text-secondary-emphasis mt-3 mb-1">{data.exportAccess.explanation}</p><p className="small text-secondary-emphasis mb-0">{data.summaryAccess.explanation}</p>
        {summaryMessage && <p className="text-warning-emphasis mt-3" role="alert">{summaryMessage}</p>}
        {summary && summary.reportId === activeId && data.summaryAccess.allowed && <section className="border-top mt-4 pt-4" aria-labelledby="expanded-title"><h2 className="h4" id="expanded-title">Expanded summary</h2><dl className="row mb-0"><dt className="col-sm-4">Metrics in this report</dt><dd className="col-sm-8">{summary.data.metric_count}</dd><dt className="col-sm-4">Organization reports</dt><dd className="col-sm-8">{summary.data.organization_report_count}</dd><dt className="col-sm-4">Metrics tracked</dt><dd className="col-sm-8">{summary.data.metrics.join(', ')}</dd><dt className="col-sm-4">Report created</dt><dd className="col-sm-8">{utcDate(summary.data.created_at)}</dd><dt className="col-sm-4">Assigned plan</dt><dd className="col-sm-8">{summary.data.plan_name} · v{summary.data.version_number}</dd></dl></section>}
      </div>}
      <section className="card p-4" aria-labelledby="reliability-title"><h2 className="h4" id="reliability-title">Export reliability checks</h2><p className="text-secondary-emphasis">Retry your most recent attempt to recover the same saved CSV, or try a new attempt to check a denial. Two simultaneous attempts use separate exports: with one unit remaining, only one can succeed. Successful attempts here consume real demonstration allowance.</p>
        <div className="d-flex flex-wrap gap-3"><button className="btn btn-outline-light" disabled={pending || !lastAttempt} onClick={() => { void exportReport(true); }}>Retry last export</button><button className="btn btn-outline-light" disabled={pending || !activeId} onClick={() => { void exportReport(); }}>Try a new export</button><button className="btn btn-outline-light" disabled={pending || !activeId || !data.exportAccess.allowed} onClick={() => { void exportReport(false, true); }}>Try two simultaneous exports</button></div>
        {pending && <p className="mt-3 mb-0" role="status">Completing the report request…</p>}
        {outcomes.map((outcome, index) => <div className={`alert ${outcome.ok ? 'alert-success' : 'alert-warning'} mt-3 mb-0`} role="status" key={outcome.attempt.requestKey}><strong>{outcomes.length > 1 ? `Attempt ${index + 1}: ` : ''}{outcome.ok ? 'Allowed. ' : 'Denied. '}</strong>{outcome.message}{outcome.result && <a className="alert-link ms-2" href={`${base}/exports/${outcome.result.export.id}`}>Download saved CSV</a>}</div>)}
      </section>
    </>}
  </section>;
}
