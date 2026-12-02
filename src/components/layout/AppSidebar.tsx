export type AppSection = 'landing' | 'overview' | 'workspace' | 'projects' | 'datasets' | 'analytics'

type AppSidebarProps = {
  activeSection: AppSection
  onNavigate: (section: AppSection) => void
}

const navigation: { id: AppSection; label: string; symbol: string }[] = [
  { id: 'overview', label: 'Overview', symbol: '◫' },
  { id: 'workspace', label: 'Annotate', symbol: '⌗' },
  { id: 'projects', label: 'Projects', symbol: '▦' },
  { id: 'datasets', label: 'Datasets', symbol: '▤' },
  { id: 'analytics', label: 'Analytics', symbol: '⌁' },
]

export function AppSidebar({ activeSection, onNavigate }: AppSidebarProps) {
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <p className="sidebar-heading">WORKSPACE</p>
      <nav className="sidebar-nav">
        {navigation.map((item) => (
          <button key={item.id} className={`nav-item${activeSection === item.id ? ' nav-item-active' : ''}`} type="button" aria-label={item.label} title={item.label} aria-current={activeSection === item.id ? 'page' : undefined} onClick={() => onNavigate(item.id)}>
            <span className="nav-marker" aria-hidden="true">{item.symbol}</span>
            <span>{item.label}</span>
            {['projects', 'datasets', 'analytics'].includes(item.id) && <span className="nav-concept">LOCAL</span>}
          </button>
        ))}
      </nav>
      <div className="sidebar-spacer" />
      <div className="sidebar-footer"><span className="status-dot" aria-hidden="true" /><span>Saved on this device</span></div>
    </aside>
  )
}
