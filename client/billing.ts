import type { Decision, Usage } from './reports';

export type BillingPlan = {
  id: number; plan_id: number; seed_key: string | null; display_name: string; description: string;
  version_number: number; monthly_price_cents: number; export_limit: number; features: { key: string; name: string }[];
};
export type CurrentPlan = {
  plan_id: number | null; version_id: number | null; display_name: string | null; version_number: number | null;
  monthly_price_cents: number | null; export_limit: number | null; status: string | null; features: { key: string; name: string }[];
};
export type BillingAccess = { reports: Decision; summary: Decision; export: Decision };
export type BillingData = {
  organization: { id: number; name: string }; current: CurrentPlan; usage: Usage; access: BillingAccess; plans: BillingPlan[];
};
export type PlanPreview = {
  current: CurrentPlan; target: BillingPlan; changed: boolean; kind: string; confirmationToken: string;
  usage: Usage; access: BillingAccess; explanation: string;
};
