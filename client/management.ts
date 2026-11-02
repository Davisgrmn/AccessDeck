import { useState } from 'react';
import { api } from './auth';

export type Feature = { id: number; key: string; name: string; description: string; archived_at: string | null; is_builtin: boolean; revision: number; references: number; published_references: number; enabled?: boolean };
export type Version = { id: number; plan_id: number; version_number: number; display_name: string; description: string; status: 'draft' | 'published'; monthly_price_cents: number; export_limit: number; revision: number; published_at: string | null; archived_at?: string | null; features: Pick<Feature, 'id' | 'key' | 'name' | 'archived_at'>[] };
export type Plan = { id: number; name: string; description: string; seed_key: string | null; archived_at: string | null; versions: Version[] };
export const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
export const versionPath = (planId: number, versionId: number) => `/plans/${planId}/versions/${versionId}`;

export function useMutation(csrfToken: string) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function mutate<T>(path: string, method: string, body: unknown, done: (result: T) => void) {
    setPending(true);
    setError('');
    try {
      const result = await api<T>(path, { method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify(body) });
      done(result);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not connect. Please try again.');
    } finally { setPending(false); }
  }
  return { pending, error, mutate };
}
