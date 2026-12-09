import SkeletonBlock from "@/app/_components/shared/Skeleton";

export default function Loading() {
  return (
    <main className="app-shell admin-shell admin-dashboard-loading" role="status" aria-label="Loading LGU dashboard" aria-busy="true">
      <aside className="sidebar admin-sidebar" aria-hidden="true">
        <div className="brand admin-sidebar-brand">
          <SkeletonBlock className="admin-loading-mark" />
          <span>VacciTrack</span>
        </div>
        <div className="workspace"><span className="workspace-dot" /> Barangay Estefania</div>
        <div className="data-mode"><span /> Checking connection</div>
        <nav className="side-nav admin-sidebar-nav">
          <p className="nav-label admin-sidebar-label">Workspace</p>
          {Array.from({ length: 9 }, (_, index) => (
            <div key={index} className="nav-item admin-nav-item">
              <SkeletonBlock className="admin-loading-nav-icon" />
              <SkeletonBlock className="admin-loading-nav-label" />
            </div>
          ))}
        </nav>
      </aside>

      <section className="content-area admin-content" aria-hidden="true">
        <header className="topbar admin-topbar">
          <SkeletonBlock className="admin-loading-crumb" />
          <div className="top-actions admin-topbar-actions">
            <SkeletonBlock className="admin-loading-alert" />
            <SkeletonBlock className="admin-loading-session" />
          </div>
        </header>
        <div className="page-content admin-page-content">
          <div className="admin-page-heading admin-loading-heading">
            <SkeletonBlock className="admin-loading-eyebrow" />
            <SkeletonBlock className="admin-loading-title" />
            <SkeletonBlock className="admin-loading-description" />
          </div>
          <div className="admin-stat-grid">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="admin-stat-card admin-loading-stat">
                <SkeletonBlock className="admin-loading-stat-icon" />
                <SkeletonBlock className="admin-loading-stat-number" />
                <SkeletonBlock className="admin-loading-stat-label" />
              </div>
            ))}
          </div>
          <div className="admin-quick-grid">
            {Array.from({ length: 3 }, (_, index) => (
              <div key={index} className="admin-quick-card admin-loading-quick">
                <SkeletonBlock className="admin-loading-quick-icon" />
                <div>
                  <SkeletonBlock className="admin-loading-quick-title" />
                  <SkeletonBlock className="admin-loading-quick-description" />
                </div>
                <SkeletonBlock className="admin-loading-quick-action" />
              </div>
            ))}
          </div>
          <div className="admin-info-grid admin-loading-info-grid">
            <div className="admin-info-card"><SkeletonBlock className="admin-loading-info-line" /><SkeletonBlock className="admin-loading-info-line" /><SkeletonBlock className="admin-loading-info-action" /></div>
            <div className="admin-info-card"><SkeletonBlock className="admin-loading-info-line" /><SkeletonBlock className="admin-loading-info-line" /><SkeletonBlock className="admin-loading-info-action" /></div>
          </div>
        </div>
      </section>
    </main>
  );
}
