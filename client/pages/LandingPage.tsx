import { DemoPlans } from '../components/DemoPlans';
import { DemoReports } from '../components/DemoReports';
import { Icon } from '../components/Icon';

export function LandingPage() {
  return (
    <>
      <section className="hero hero-grid" aria-labelledby="welcome-title">
        <div><p className="eyebrow">SUBSCRIPTION ACCESS, MADE CLEAR</p>
          <h1 id="welcome-title">The right features.<br />The right <span>access.</span></h1>
          <p className="hero-description">Manage your plans, understand customer usage, and see exactly why a feature is available.</p>
          <div className="d-flex flex-wrap gap-3"><a className="btn btn-primary" href="/register"><Icon name="arrow" size={15} /> Create an account</a><a className="btn btn-outline-light" href="#plans">Explore demo plans</a></div>
          <p className="hero-note">One place for plans, permissions, and usage.</p>
        </div>
        <div className="hero-preview" aria-label="Illustrative customer access preview">
          <div className="preview-toolbar"><span className="preview-dots" aria-hidden="true"><i /><i /><i /></span><span>EXAMPLE CUSTOMER ACCESS</span></div>
          <div className="preview-title"><div><strong>Sample organization</strong><p>Pro · published plan</p></div><span className="status-pill status-pill--success">Active</span></div>
          <div className="preview-feature"><span>Report preview</span><strong>Included</strong></div><div className="preview-feature"><span>CSV export</span><strong>Included</strong></div><div className="preview-feature"><span>Expanded summary</span><strong>Included</strong></div>
          <div className="preview-usage"><div><span>Example monthly export allowance</span><strong>7 / 10</strong></div><div className="progress" aria-hidden="true"><div className="progress-bar" style={{ width: '70%' }} /></div></div>
          <div className="preview-feedback"><Icon name="check" size={16} /><div><strong>Access allowed</strong><p>3 exports remaining in this example month.</p></div></div>
        </div>
      </section>
      <section className="landing-highlights" aria-label="How AccessDeck works"><article className="card"><span className="icon-tile"><Icon name="plans" /></span><h2>Build your plans</h2><p>Set included features and monthly allowances in a clear plan builder.</p></article><article className="card"><span className="icon-tile"><Icon name="features" /></span><h2>Explain every decision</h2><p>Know which plan rule or limit determines a customer’s access.</p></article><article className="card"><span className="icon-tile"><Icon name="usage" /></span><h2>Keep usage visible</h2><p>Give customers a clear view of what they have used and what remains.</p></article></section>
      <DemoPlans />
      <DemoReports />
    </>
  );
}
