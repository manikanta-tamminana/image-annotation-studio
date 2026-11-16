export function AppSidebar() {
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <p className="sidebar-heading">STUDIO</p>
      <nav className="sidebar-nav">
        <a className="nav-item nav-item-active" href="#workspace" aria-current="page">
          <span className="nav-marker" aria-hidden="true">W</span>
          Workspace
        </a>
      </nav>
      <div className="sidebar-footer"><span className="status-dot" aria-hidden="true" />Local workspace ready</div>
    </aside>
  )
}
