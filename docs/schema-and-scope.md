# Final schema and wireframe scope

AccessDeck's final scope is one demonstration reporting product, three initial
tiers (Free, Pro, Team), and CSV exports metered by UTC calendar month. Reports and
sample organizations are fictional. No stretch goals are planned for this project.

## Final database structure

The five [SQL migrations](../db/migrations) are the source of truth. They upgrade
existing installations without replacing account or usage data. [Seeding](../db/seed.sql)
preserves existing published versions, assignments, and consumed usage.

| Tables | Stored data and relationships |
| --- | --- |
| `organizations`, `users` | Organization identity and demo flag; users have a unique case-insensitive email, salted password hash, active flag, and role. Each customer belongs to one organization; managers may have none. |
| `plans`, `plan_versions` | Logical tiers and draft/published snapshots of name, description, USD price, and export allowance. Plan/version pairs are unique; each plan has at most one draft. |
| `features`, `plan_entitlements` | Stable capability keys and enabled features for each plan version. Each version/feature pair is unique. |
| `subscriptions` | One assignment per organization, referencing a published version, with active/paused/canceled status and change time. |
| `usage_periods` | One organization/metric/UTC-month counter, including start, end, and nonnegative consumption. |
| `demo_reports` | Organization-owned fictional report rows; only explicitly public demo reports appear on the landing page. |
| `usage_events` | One successful export per organization/request key, linked to its report and month. Saved CSV, filename, title, actor, and plan version preserve the original result. Snapshot fields are nullable for older records. |
| `audit_logs` | Actor, optional organization, action, affected record, timestamp, and JSON details containing explanations, outcomes, or before/after values. |
| `auth_sessions`, `auth_rate_limits` | Hashed session tokens, CSRF tokens, optional signed-in user, expiry, and persistent hashed throttle buckets. Anonymous sessions support registration/sign-in. |
| `schema_migrations` | Applied migration filenames; startup applies pending migrations and seed data in a transaction under an advisory lock. |

```mermaid
erDiagram
    organizations |o--o{ users : membership
    users |o--o{ auth_sessions : sessions
    organizations ||--o| subscriptions : assignment
    plans ||--o{ plan_versions : versions
    plan_versions ||--o{ subscriptions : terms
    plan_versions ||--o{ plan_entitlements : includes
    features ||--o{ plan_entitlements : grants
    organizations ||--o{ demo_reports : owns
    organizations ||--o{ usage_periods : meters
    usage_periods ||--o{ usage_events : counts
    demo_reports ||--o{ usage_events : exported
    plan_versions |o--o{ usage_events : snapshot
    users |o--o{ usage_events : actor
    organizations |o--o{ audit_logs : scope
    users |o--o{ audit_logs : actor
```

Published version settings and entitlements are immutable through database triggers.
Referenced/built-in feature keys stay fixed. Composite foreign keys keep export
reports and counters within the same organization. Exports and subscription changes
lock the same organization row; counters, saved results, and audit entries commit
together. Repeated export keys recover the saved result without consuming again.

## Final wireframe scope

All twelve page families in the proposal remain core. Sign-in and registration
are two Account Access states; the customer and manager share `/dashboard` with
different authorized content. The finished implementation makes these choices:

| Area | Final implementation |
| --- | --- |
| Shared design | Two-ring SVG logo, dark charcoal surfaces, purple accents, shared header/footer, and role-aware sidebar. Mobile navigation collapses and supports Escape. |
| Dashboards | Customers see their plan, allowance, feature decisions, and activity. Managers see real customer registrations, active subscriptions by plan, recent access outcomes, and management actions. |
| Plans and features | Forms manage drafts and definitions; publishing fixes version terms. Later versions take effect for existing customers only after an explicit assignment. Referenced records are archived. |
| Customer search/details | Server filters and pagination, organization profile editing, subscription assignment, feature explanations, and actual recent activity. |
| Usage and reports | Private previews, expanded summaries, CSV exports, monthly allowance progress, dated saved exports, and retry/concurrency controls. Dashboard/chart values come from application records. |
| Billing | Customers preview and confirm immediate demonstration upgrades, downgrades, or a return to Free. Consumed usage is retained. Prices are informational; no payment is collected. |
| Event History | Managers filter actual audit/export activity by organization, action, outcome, UTC dates, and search text. Older usage entries are included without duplicating audited exports. |

Stripe checkout, invoices, payment-period cancellation, webhook processing,
background-worker statistics/retries, Docker/Compose, Terraform, deployment pipelines,
load benchmarking, and advanced rollback are outside the final scope. Profile,
Settings, notifications, and help-center controls pictured in the wireframes were
supplementary concepts, not additional committed pages.

The production React build and API are served by Express behind Nginx. A systemd
service starts the app and its private PostgreSQL cluster. Local startup is
`./start.sh`; deployment, HTTPS configuration, logs, backups, and actual EC2 reboot
verification are described in [Setup and operations](operations.md).
