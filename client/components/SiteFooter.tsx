export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-inner d-flex flex-wrap gap-3 justify-content-between text-secondary-emphasis small">
        <span>AccessDeck <span className="footer-description">· Subscription access &amp; usage</span></span>
        <a className="text-secondary-emphasis" href="/api/health">System health</a>
      </div>
    </footer>
  );
}
