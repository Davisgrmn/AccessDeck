import { useEffect, useRef, useState } from 'react';
import type { AuthUser } from '../auth';
import { BrandMark } from './BrandMark';
import { Icon, type IconName } from './Icon';

type NavigationLink = { href: string; label: string; icon: IconName; active?: boolean };

export function SiteHeader({ user = null, onSignOut, signingOut = false }: { user?: AuthUser | null; onSignOut?: () => void; signingOut?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const path = typeof window === 'undefined' ? '' : window.location.pathname;
  const manager = user?.role === 'product_manager';
  const organizationRoute = path.match(/^\/organizations\/([1-9][0-9]*)(?:\/(reports|usage))?$/);
  const links: NavigationLink[] = [
    { href: '/dashboard', label: 'Dashboard', icon: 'dashboard', active: path === '/dashboard' },
    { href: '/plans', label: 'Plans', icon: 'plans', active: path === '/plans' },
    ...(manager ? [
      { href: '/plans/new', label: 'Plan builder', icon: 'builder' as const, active: path === '/plans/new' || /^\/plans\/\d+\/versions\//.test(path) },
      { href: '/features', label: 'Features', icon: 'features' as const, active: path === '/features' },
      { href: '/manage', label: 'Customers', icon: 'customers' as const, active: path === '/manage' },
      { href: '/events', label: 'Events', icon: 'events' as const, active: path === '/events' },
    ] : [
      { href: '/organization', label: 'My organization', icon: 'organization' as const, active: path === '/organization' || Boolean(organizationRoute && !organizationRoute[2]) },
      { href: '/reports', label: 'Reports', icon: 'reports' as const, active: path === '/reports' || organizationRoute?.[2] === 'reports' },
      { href: '/usage', label: 'Usage', icon: 'usage' as const, active: path === '/usage' || organizationRoute?.[2] === 'usage' },
      { href: '/billing', label: 'Billing', icon: 'billing' as const, active: path === '/billing' },
    ]),
  ];
  const contextLinks: NavigationLink[] = manager && organizationRoute ? [
    { href: `/organizations/${organizationRoute[1]}`, label: 'Customer details', icon: 'organization', active: !organizationRoute[2] },
    { href: `/organizations/${organizationRoute[1]}/reports`, label: 'Customer reports', icon: 'reports', active: organizationRoute[2] === 'reports' },
    { href: `/organizations/${organizationRoute[1]}/usage`, label: 'Customer usage', icon: 'usage', active: organizationRoute[2] === 'usage' },
  ] : [];
  useEffect(() => {
    if (!menuOpen) return;
    function close(event: KeyboardEvent) { if (event.key === 'Escape') { setMenuOpen(false); menuButton.current?.focus(); } }
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menuOpen]);
  const initials = user?.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

  return <>
    <header className={`site-header${user ? ' site-header--workspace' : ''}`}>
      <div className={`site-header-inner${user ? '' : ' container'}`}>
        <div className="header-brand">
          {user && <button className="mobile-menu-button" ref={menuButton} aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={menuOpen} aria-controls="workspace-navigation" onClick={() => setMenuOpen((open) => !open)}><Icon name={menuOpen ? 'close' : 'menu'} /></button>}
          <a className="brand" href="/" aria-label="AccessDeck home"><BrandMark /><span>AccessDeck</span></a>
        </div>
        {user ? <div className="workspace-topbar">
          <span className="workspace-label">{manager ? 'Product management' : user.organization_name ?? 'Your workspace'}</span>
          <div className="header-account"><a className="btn btn-primary btn-sm header-action" href={manager ? '/plans/new' : '/billing'}>{manager ? 'Create a plan' : 'Manage plan'}<Icon name="arrow" size={14} /></a>
            <span className="account-avatar" aria-hidden="true">{initials}</span><div className="account-identity"><span>{user.name}</span><small>{manager ? 'Product manager' : 'Customer'}</small></div>
          </div>
        </div> : <nav className="public-navigation" aria-label="Main navigation"><a className="public-section-link" href="/#plans">Demo plans</a><a className="public-section-link" href="/#reports">Report samples</a><a className="btn btn-outline-light btn-sm" href="/login">Sign in</a><a className="btn btn-primary btn-sm" href="/register">Create account</a></nav>}
      </div>
    </header>
    {user && <aside id="workspace-navigation" className={`workspace-sidebar${menuOpen ? ' is-open' : ''}`} aria-label="Workspace sidebar">
      <nav aria-label="Main navigation"><p className="sidebar-caption">{manager ? 'MANAGEMENT' : 'YOUR WORKSPACE'}</p><ul className="sidebar-links">{links.map((link) => <SidebarLink key={link.href} link={link} />)}</ul>
        {contextLinks.length > 0 && <><p className="sidebar-caption mt-4">SELECTED CUSTOMER</p><ul className="sidebar-links">{contextLinks.map((link) => <SidebarLink key={link.href} link={link} />)}</ul></>}
      </nav>
      <div className="sidebar-bottom"><p className="sidebar-caption">ACCOUNT</p><button className="sidebar-signout" onClick={onSignOut} disabled={signingOut}><span className="sidebar-icon"><Icon name="signout" /></span>{signingOut ? 'Signing out…' : 'Sign out'}</button>
        <div className="sidebar-resources"><strong>Explore AccessDeck</strong><p>Plans, access, and usage in one place.</p><a href="/#plans">Demo plans <Icon name="arrow" size={13} /></a><a href="/#reports">Report samples <Icon name="arrow" size={13} /></a></div>
      </div>
    </aside>}
  </>;
}

function SidebarLink({ link }: { link: NavigationLink }) {
  return <li><a className={`sidebar-link${link.active ? ' is-active' : ''}`} href={link.href} aria-current={link.active ? 'page' : undefined}><span className="sidebar-icon"><Icon name={link.icon} /></span><span>{link.label}</span></a></li>;
}
