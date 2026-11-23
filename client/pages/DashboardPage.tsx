import type { ReactNode } from 'react';
import type { AuthUser } from '../auth';
import { Resource } from '../components/Resource';
import { Icon, type IconName } from '../components/Icon';
import { activityDescription, type ActivityEntry } from '../activity';
import { utcDate, type Decision, type Usage } from '../reports';
import { money } from '../management';

type Dashboard = {
  summary?: { organizations: number; customers: number; plans: number };
  plans?: { id: number; name: string; organizations: number }[];
  signups?: { date: string; customers: number }[];
  usage?: Usage; monthly_price_cents?: number | null; features?: { key: string; name: string }[];
  access?: { reports: Decision; summary: Decision; export: Decision }; activity: ActivityEntry[];
};

export function DashboardPage({ user }: { user: AuthUser }) {
  const manager = user.role === 'product_manager';
  return <section className="dashboard-page" aria-labelledby="dashboard-title">
    <div className="page-heading"><div><p className="eyebrow">{manager ? 'PRODUCT MANAGER' : 'CUSTOMER WORKSPACE'}</p><h1 id="dashboard-title">Dashboard</h1><p className="page-description">Welcome back, {user.name.split(' ')[0]}. {manager ? 'Here’s what’s happening across your product.' : 'Your plan, access, and usage at a glance.'}</p></div>
      <span className="dashboard-period"><Icon name="clock" size={15} />{new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}<span>UTC</span></span>
    </div>
    <Resource<Dashboard> path="/api/dashboard">{(data) => <>
      {manager && data.summary ? <ManagerOverview data={data} /> : data.usage ? <CustomerOverview data={data} usage={data.usage} /> : null}
      <div className="dashboard-detail-grid"><RecentActivity entries={data.activity} manager={manager} /><QuickActions manager={manager} /></div>
      {!manager && data.access && <section className="card dashboard-access" aria-labelledby="dashboard-access-title"><div className="panel-heading"><div><h2 id="dashboard-access-title">Your feature access</h2><p>Permissions from your assigned plan and current usage.</p></div><span className="icon-tile"><Icon name="features" /></span></div>
        <div className="access-cards">{Object.values(data.access).map((decision) => <div className="access-card" key={decision.feature}>
          <div className="d-flex justify-content-between gap-2 align-items-center"><h3>{({ view_reports: 'Report previews', expanded_summary: 'Expanded summaries', export_csv: 'CSV exports' } as Record<string, string>)[decision.feature]}</h3><span className={`status-pill ${decision.allowed ? 'status-pill--success' : 'status-pill--muted'}`}>{decision.allowed ? 'Available' : 'Unavailable'}</span></div>
          <p>{decision.explanation}</p>
        </div>)}</div>
      </section>}
    </>}</Resource>
  </section>;
}

function ManagerOverview({ data }: { data: Dashboard }) {
  const summary = data.summary!;
  const outcomes = data.activity.filter((entry) => entry.outcome === 'allowed' || entry.outcome === 'denied');
  const allowed = outcomes.filter((entry) => entry.outcome === 'allowed').length;
  const denied = outcomes.length - allowed;
  const subscriptions = data.plans?.reduce((total, plan) => total + plan.organizations, 0) ?? 0;
  return <div className="dashboard-overview-grid">
    <section className="card dashboard-card" aria-labelledby="customer-summary-title"><div className="panel-heading"><h2 id="customer-summary-title">Customer summary</h2><a className="panel-link" href="/manage">View customers<Icon name="chevron" size={13} /></a></div>
      <div className="dashboard-stat">{summary.customers}<span>active customer{summary.customers === 1 ? '' : 's'}</span></div>
      <SignupChart points={data.signups ?? []} /><div className="card-footnote"><span className="legend-dot" />New accounts · last 14 days · UTC</div>
      <div className="dashboard-mini-stats"><span><strong>{summary.organizations}</strong> organizations</span><span><strong>{summary.plans}</strong> plans in catalog</span></div>
    </section>
    <section className="card dashboard-card" aria-labelledby="access-overview-title"><div className="panel-heading"><h2 id="access-overview-title">Recent access outcomes</h2><span className="icon-tile"><Icon name="features" size={17} /></span></div>
      <div className="outcome-overview"><div className="outcome-ring" style={{ background: outcomes.length ? `conic-gradient(var(--accent) 0 ${allowed / outcomes.length * 100}%, var(--warning) ${allowed / outcomes.length * 100}% 100%)` : 'var(--surface-raised)' }} role="img" aria-label={`${allowed} allowed and ${denied} denied outcomes in the recent activity`}><div><strong>{outcomes.length}</strong><span>decisions</span></div></div>
        <div className="outcome-legend"><span><i className="legend-dot" />Allowed<strong>{allowed}</strong></span><span><i className="legend-dot legend-dot--warning" />Denied<strong>{denied}</strong></span></div>
      </div>
      <p className="card-footnote">From the last {data.activity.length} activity records.</p><a className="panel-link mt-auto" href="/events">Review access history <Icon name="arrow" size={14} /></a>
    </section>
    <section className="card dashboard-card" aria-labelledby="active-plans-title"><div className="panel-heading"><h2 id="active-plans-title">Active plans</h2><a className="panel-link" href="/plans">See all<Icon name="chevron" size={13} /></a></div>
      <p className="card-footnote">{subscriptions} active demonstration subscription{subscriptions === 1 ? '' : 's'}</p>
      <div className="plan-distribution">{data.plans?.map((plan) => <div className="plan-distribution-row" key={plan.id}><div><span>{plan.name}</span><strong>{plan.organizations}</strong></div><div className="mini-track"><span style={{ width: `${subscriptions ? plan.organizations / subscriptions * 100 : 0}%` }} /></div></div>)}</div>
      {!data.plans?.length && <p className="empty-panel">Publish a plan to see its subscriptions here.</p>}<a className="panel-link mt-auto" href="/plans/new"><Icon name="plus" size={14} />Create a plan</a>
    </section>
  </div>;
}

function CustomerOverview({ data, usage }: { data: Dashboard; usage: Usage }) {
  const percentage = usage.limit ? Math.min(100, usage.used / usage.limit * 100) : usage.used ? 100 : 0;
  const active = usage.subscription_status === 'active';
  return <div className="dashboard-overview-grid">
    <section className="card dashboard-card" aria-labelledby="your-subscription-title"><div className="panel-heading"><h2 id="your-subscription-title">Your subscription</h2><span className={`status-pill ${active ? 'status-pill--success' : 'status-pill--muted'}`}>{usage.subscription_status ?? 'Unassigned'}</span></div>
      <div className="subscription-plan">{usage.plan_name ?? 'Unassigned'}{usage.version_number && <span>version {usage.version_number}</span>}</div><p className="subscription-organization">{usage.organization_name}</p>
      <div className="subscription-price">{data.monthly_price_cents == null ? '—' : money(data.monthly_price_cents)}<span>/ month</span></div><p className="card-footnote">Informational price · no payment collected</p>
      <a className="panel-link mt-auto" href="/billing">Manage demonstration plan<Icon name="arrow" size={14} /></a>
    </section>
    <section className="card dashboard-card" aria-labelledby="dashboard-usage-title"><div className="panel-heading"><h2 id="dashboard-usage-title">Monthly CSV usage</h2><span className="icon-tile"><Icon name="usage" size={17} /></span></div>
      <p className="dashboard-stat" data-testid="usage-total">{usage.used} / {usage.limit}<span>exports used</span></p>
      <div className="progress dashboard-progress" role="progressbar" aria-label="Monthly export allowance" aria-valuemin={0} aria-valuemax={Math.max(usage.limit, 1)} aria-valuenow={Math.min(usage.used, Math.max(usage.limit, 1))} aria-valuetext={`${usage.used} exports used of ${usage.limit}`}><div className="progress-bar" style={{ width: `${percentage}%` }} /></div>
      <p className="card-footnote" data-testid="usage-remaining">{usage.remaining} exports remaining this UTC month.</p><p className="card-footnote">Resets {new Date(usage.period_end).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })} at 00:00 UTC.</p>
      <a className="panel-link mt-auto" href="/usage">View usage and saved exports<Icon name="arrow" size={14} /></a>
    </section>
    <section className="card dashboard-card" aria-labelledby="included-features-title"><div className="panel-heading"><h2 id="included-features-title">Included features</h2><span className="icon-tile"><Icon name="features" size={17} /></span></div>
      <ul className="feature-checklist">{data.features?.map((feature) => <li key={feature.key}><span><Icon name="check" size={14} /></span>{feature.name}</li>)}</ul>
      {!data.features?.length && <p className="empty-panel">No features are included in this plan.</p>}<p className="card-footnote">Access follows your subscription status and remaining allowance.</p><a className="panel-link mt-auto" href="/reports">Open reports<Icon name="arrow" size={14} /></a>
    </section>
  </div>;
}

function SignupChart({ points }: { points: { date: string; customers: number }[] }) {
  if (!points.length) return <p className="empty-panel">No registration history yet.</p>;
  const maximum = Math.max(1, ...points.map((point) => point.customers));
  const coordinates = points.map((point, index) => `${index / Math.max(1, points.length - 1) * 300},${76 - point.customers / maximum * 64}`);
  const last = points[points.length - 1];
  const label = (date: string) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return <div className="signup-chart"><svg viewBox="0 0 300 86" role="img" aria-label={`${points.reduce((total, point) => total + point.customers, 0)} new customer accounts over the last 14 UTC days`}><defs><linearGradient id="signup-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#a56bea" stopOpacity=".24" /><stop offset="100%" stopColor="#a56bea" stopOpacity="0" /></linearGradient></defs><path d="M0 25H300M0 51H300M0 77H300" stroke="currentColor" strokeOpacity=".1" strokeDasharray="3 4" /><polygon points={`0,86 ${coordinates.join(' ')} 300,86`} fill="url(#signup-fill)" /><polyline points={coordinates.join(' ')} fill="none" stroke="#b780ef" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></svg><div className="chart-axis"><span>{label(points[0].date)}</span><span>{label(last.date)}</span></div></div>;
}

function RecentActivity({ entries, manager }: { entries: ActivityEntry[]; manager: boolean }) {
  return <section className="card dashboard-activity" aria-labelledby="dashboard-activity-title"><div className="panel-heading"><div><h2 id="dashboard-activity-title">Recent activity</h2><p>{manager ? 'Changes and actions across your organizations.' : 'The latest activity in your organization.'}</p></div><a className="panel-link" href={manager ? '/events' : '/organization'}>View {manager ? 'full history' : 'organization'}<Icon name="chevron" size={13} /></a></div>
    {entries.length ? <div className="table-responsive"><table className="table dashboard-activity-table"><caption className="visually-hidden">Actual application activity</caption><thead><tr><th scope="col">Time</th><th scope="col">{manager ? 'Organization' : 'Actor'}</th><th scope="col">Action</th><th scope="col">Outcome</th></tr></thead><tbody>{entries.map((entry) => <tr key={entry.id}>
      <td><time dateTime={entry.created_at} title={utcDate(entry.created_at)}>{new Date(entry.created_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })}<small>{new Date(entry.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })} UTC</small></time></td>
      <td>{manager && entry.organization_id ? <a href={`/organizations/${entry.organization_id}`}>{entry.organization_name}</a> : manager ? 'Product configuration' : entry.actor}</td>
      <td><span title={activityDescription(entry)}>{entry.action.replaceAll('.', ' ').replaceAll('_', ' ')}</span><small className="activity-action-key">{entry.action}</small></td>
      <td><span className={`status-pill ${entry.outcome === 'denied' ? 'status-pill--warning' : 'status-pill--success'}`}>{entry.outcome}</span></td>
    </tr>)}</tbody></table></div> : <div className="dashboard-empty"><span className="icon-tile"><Icon name="activity" size={22} /></span><h3>Your activity starts here</h3><p>{manager ? 'Plan changes, access checks, and exports will appear as your product is used.' : 'Open a report or change your demonstration plan to see activity here.'}</p></div>}
  </section>;
}

function QuickActions({ manager }: { manager: boolean }) {
  const actions: { href: string; label: string; icon: IconName; detail: string }[] = manager ? [
    { href: '/plans/new', label: 'Create a plan', icon: 'plus', detail: 'Define features and an allowance' },
    { href: '/features', label: 'Manage features', icon: 'features', detail: 'Configure your feature catalog' },
    { href: '/manage', label: 'Search customers', icon: 'customers', detail: 'Inspect subscriptions and access' },
    { href: '/events', label: 'Search event history', icon: 'events', detail: 'Review real application activity' },
  ] : [
    { href: '/reports', label: 'Open reports', icon: 'reports', detail: 'View data and export a CSV' },
    { href: '/billing', label: 'Manage demonstration plan', icon: 'billing', detail: 'Preview an upgrade or downgrade' },
    { href: '/usage', label: 'View usage', icon: 'usage', detail: 'Track exports and your allowance' },
    { href: '/organization', label: 'Open my organization', icon: 'organization', detail: 'See subscription details and activity' },
  ];
  return <section className="card dashboard-quick-actions" aria-labelledby="quick-actions-title"><div className="panel-heading"><h2 id="quick-actions-title">Quick actions</h2><span className="icon-tile"><Icon name="builder" size={16} /></span></div><div className="quick-action-list">{actions.map((action) => <ActionLink key={action.href} {...action} />)}</div><div className="dashboard-help"><Icon name="features" size={16} /><p>{manager ? 'Published plans keep their assigned terms. Edit a draft to make changes.' : 'Your organization’s data and exports stay within your workspace.'}</p></div></section>;
}

function ActionLink({ href, label, icon, detail }: { href: string; label: string; icon: IconName; detail: ReactNode }) {
  return <a className="quick-action" href={href}><span className="icon-tile"><Icon name={icon} size={17} /></span><span><strong>{label}</strong><small>{detail}</small></span><Icon name="chevron" size={15} /></a>;
}
