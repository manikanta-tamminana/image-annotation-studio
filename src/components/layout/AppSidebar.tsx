const navigationItems = [
  { label: 'Workspace', marker: 'W', active: true },
  { label: 'Projects', marker: 'P', active: false },
]

export function AppSidebar() {
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <p className="sidebar-heading">STUDIO</p>
      <nav className="sidebar-nav">
        {navigationItems.map(({ label, marker, active }) => (
          <a
            className={`nav-item${active ? ' nav-item-active' : ''}`}
            href={active ? '#workspace' : '#projects'}
            aria-current={active ? 'page' : undefined}
            key={label}
          >
            <span className="nav-marker" aria-hidden="true">{marker}</span>
            {label}
          </a>
        ))}
      </nav>
      <div className="sidebar-footer"><span className="status-dot" aria-hidden="true" />Setup is ready for the next phase</div>
    </aside>
  )
}
