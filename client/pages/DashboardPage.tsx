import type { AuthUser } from '../auth';
import { Resource } from '../components/Resource';
import { ActivityList } from '../components/ActivityList';
import { UsageSummary } from '../components/UsageSummary';
import type { ActivityEntry } from '../activity';
import type { Usage } from '../reports';
import { money } from '../management';

type Dashboard = { summary?: { organizations: number; customers: number; plans: number }; usage?: Usage;
  monthly_price_cents?: number | null; features?: { key: string; name: string }[]; activity: ActivityEntry[] };

export function DashboardPage({ user }: { user: AuthUser }) {
  return (
    <section aria-labelledby="dashboard-title">
      <p className="eyebrow">{user.role === 'product_manager' ? 'PRODUCT MANAGER' : 'CUSTOMER WORKSPACE'}</p>
      <h1 id="dashboard-title" className="h2">Welcome, {user.name}.</h1>
      <p className="text-secondary-emphasis">Signed in as {user.email}.</p>
      <Resource<Dashboard> path="/api/dashboard">
        {({ summary, usage, monthly_price_cents, features, activity }) => <>{summary ? (
          <>
            <div className="row g-3 my-3">
              {Object.entries(summary).map(([label, value]) => <div className="col-sm-4" key={label}><div className="card p-4"><p className="text-capitalize text-secondary-emphasis">{label}</p><p className="display-6 mb-0">{value}</p></div></div>)}
            </div>
            <div className="d-flex flex-wrap gap-3"><a className="btn btn-primary" href="/manage">Search customers</a><a className="btn btn-outline-light" href="/plans">Manage plans</a><a className="btn btn-outline-light" href="/features">Manage features</a><a className="btn btn-outline-light" href="/events">Search event history</a></div>
          </>
        ) : (
          <><div className="card p-4 mt-4">
            <h2 className="h4">{user.organization_name}</h2>
            <p>Informational monthly price: {monthly_price_cents == null ? 'Unassigned' : money(monthly_price_cents)}. No payment is collected.</p>
            <p>Included features: {features?.map((feature) => feature.name).join(', ') || 'None'}.</p>
            <div className="d-flex flex-wrap gap-3"><a className="btn btn-primary" href="/organization">Open my organization</a><a className="btn btn-outline-light" href="/reports">Open reports</a><a className="btn btn-outline-light" href="/usage">View usage</a><a className="btn btn-outline-light" href="/billing">Manage demonstration plan</a></div>
          </div>{usage && <UsageSummary usage={usage} />}</>
        )}<section className="card p-4 mt-4" aria-labelledby="dashboard-activity-title"><h2 id="dashboard-activity-title" className="h4">Recent activity</h2><ActivityList entries={activity} manager={user.role === 'product_manager'} /></section></>}
      </Resource>
    </section>
  );
}
