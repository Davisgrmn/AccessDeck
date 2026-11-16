import { AppLayout } from './components/AppLayout';
import { LandingPage } from './pages/LandingPage';
import { useEffect, useState } from 'react';
import { api, type Session } from './auth';
import { AccountPage } from './pages/AccountPage';
import { DashboardPage } from './pages/DashboardPage';
import { OrganizationPage } from './pages/OrganizationPage';
import { OrganizationsPage } from './pages/OrganizationsPage';
import { PlansPage } from './pages/PlansPage';
import { PlanBuilderPage } from './pages/PlanBuilderPage';
import { FeaturesPage } from './pages/FeaturesPage';
import { ReportsPage } from './pages/ReportsPage';
import { UsagePage } from './pages/UsagePage';
import { BillingPage } from './pages/BillingPage';
import { EventsPage } from './pages/EventsPage';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const path = window.location.pathname;
  const publicPage = ['/', '/login', '/register', '/plans'].includes(path);
  const versionRoute = path.match(/^\/plans\/([1-9][0-9]*)\/versions\/([1-9][0-9]*)$/);
  const managerPage = ['/manage', '/features', '/plans/new', '/events'].includes(path) || Boolean(versionRoute);
  const reportRoute = path.match(/^\/organizations\/([1-9][0-9]*)\/(reports|usage)$/);
  useEffect(() => {
    const controller = new AbortController();
    api<Session>('/api/auth/session', { signal: controller.signal }).then(setSession).catch(() => {
      if (!controller.signal.aborted) setError('Could not load your session. Please reload the page.');
    });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!session) return;
    if (!publicPage && !session.user) window.location.replace('/login');
    if (session.user && ['/login', '/register'].includes(path)) window.location.replace('/dashboard');
  }, [session, publicPage, path]);

  async function signOut() {
    if (!session) return;
    setSigningOut(true);
    try {
      await api<void>('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken }, body: '{}' });
      window.location.assign('/login');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not sign out. Please try again.');
      setSigningOut(false);
    }
  }

  let page;
  if (!session) page = <p role="status">Loading your session…</p>;
  else if (path === '/') page = <LandingPage />;
  else if (path === '/login' || path === '/register') page = session.user ? <p role="status">Opening your dashboard…</p> : <AccountPage mode={path === '/login' ? 'login' : 'register'} session={session} onAuthenticated={setSession} />;
  else if (path === '/plans') page = <PlansPage user={session.user} csrfToken={session.csrfToken} />;
  else if (!session.user) page = <p role="status">Opening sign-in…</p>;
  else if (managerPage && session.user.role !== 'product_manager') page = <div className="alert alert-warning" role="alert">This page requires a product manager account. <a className="alert-link" href="/dashboard">Return to your dashboard</a>.</div>;
  else if (path === '/dashboard') page = <DashboardPage user={session.user} />;
  else if (path === '/billing') page = session.user.role === 'customer' ? <BillingPage csrfToken={session.csrfToken} /> : <p>Customers manage their own demonstration subscriptions here. <a href="/manage">Open customer details to assign a plan as a manager</a>.</p>;
  else if (path === '/events') page = <EventsPage />;
  else if (path === '/reports' || path === '/usage') page = session.user.organization_id
    ? path === '/reports' ? <ReportsPage organizationId={session.user.organization_id} csrfToken={session.csrfToken} /> : <UsagePage organizationId={session.user.organization_id} />
    : <p>Select a customer organization to open its reports or usage. <a href="/manage">Search customers</a>.</p>;
  else if (reportRoute) page = reportRoute[2] === 'reports' ? <ReportsPage organizationId={Number(reportRoute[1])} csrfToken={session.csrfToken} /> : <UsagePage organizationId={Number(reportRoute[1])} />;
  else if (path === '/organization' && session.user.organization_id) page = <OrganizationPage organizationId={session.user.organization_id} user={session.user} csrfToken={session.csrfToken} />;
  else if (path === '/manage') page = <OrganizationsPage />;
  else if (path === '/features') page = <FeaturesPage csrfToken={session.csrfToken} />;
  else if (path === '/plans/new') page = <PlanBuilderPage csrfToken={session.csrfToken} />;
  else if (versionRoute) page = <PlanBuilderPage planId={Number(versionRoute[1])} versionId={Number(versionRoute[2])} csrfToken={session.csrfToken} />;
  else if (/^\/organizations\/[1-9][0-9]*$/.test(path)) page = <OrganizationPage organizationId={Number(path.split('/')[2])} user={session.user} csrfToken={session.csrfToken} />;
  else page = <p>This page is unavailable. <a href="/dashboard">Open your dashboard</a>.</p>;

  return <AppLayout user={session?.user} onSignOut={() => { void signOut(); }} signingOut={signingOut}>
    {error && <div className="alert alert-danger" role="alert">{error} <a className="alert-link" href={path}>Reload page</a></div>}
    {page}
  </AppLayout>;
}
