export type ActivityEntry = {
  id: string; source: 'audit' | 'usage'; record_id: number; organization_id: number | null; organization_name: string | null;
  actor: string; actor_user_id: number | null; action: string; outcome: string; target_type: string; target_id: number;
  created_at: string; details: Record<string, unknown>;
};

export function activityDescription(entry: Pick<ActivityEntry, 'action' | 'details'>) {
  if (typeof entry.details.explanation === 'string') return entry.details.explanation;
  if (entry.action === 'subscription.changed') {
    const after = entry.details.after as { display_name?: string; version_number?: number; status?: string } | undefined;
    if (after) return `Demonstration subscription assigned to ${after.display_name ?? 'plan'} v${after.version_number ?? '—'} (${after.status ?? 'unassigned'}).`;
  }
  if (entry.action === 'organization.updated') return `Organization name changed from ${entry.details.before} to ${entry.details.after}.`;
  return entry.action.replaceAll('.', ' ').replaceAll('_', ' ');
}
