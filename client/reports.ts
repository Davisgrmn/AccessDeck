export type Usage = { organization_id: number; organization_name: string; plan_name: string | null; version_number: number | null; subscription_status: string | null; used: number; limit: number; remaining: number; period_start: string; period_end: string };
export type Decision = Usage & { feature: string; allowed: boolean; code: string; explanation: string };
export type ReportList = { reports: { id: number; title: string }[]; reportAccess: Decision; summaryAccess: Decision; exportAccess: Decision; usage: Usage };
export type Report = { id: number; title: string; sample_data: { label: string; value: number }[]; created_at: string };
export type ExportResult = { export: { id: number; report_id: number; report_title: string; csv_data: string; file_name: string; created_at: string }; replayed: boolean; usage: Usage };
export type ExpandedSummary = { title: string; metric_count: number; organization_report_count: number; metrics: string[]; created_at: string; plan_name: string; version_number: number };
export type ExportEvent = { id: number; report_id: number; report_title: string; actor: string; created_at: string; downloadable: boolean; period_start: string; period_end: string; plan_name: string | null; version_number: number | null; quantity: number };
export const utcDate = (value: string) => new Date(value).toLocaleString('en-US', { timeZone: 'UTC' }) + ' UTC';

export function exportRequestKey(source: Pick<Crypto, 'getRandomValues'> | undefined = globalThis.crypto): string {
  // randomUUID is restricted to secure contexts; getRandomValues also works on
  // the public-IP HTTP deployment. Keep 128 bits of randomness for request keys.
  if (!source || typeof source.getRandomValues !== 'function') throw new Error('Your browser could not create an export request. Please reload the page or use a current browser.');
  const bytes = source.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function downloadCsv(result: ExportResult) {
  const url = URL.createObjectURL(new Blob([result.export.csv_data], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = result.export.file_name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
