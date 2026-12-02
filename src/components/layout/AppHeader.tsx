import type { SessionStatus } from '../../features/auth/sessionClient'

export type ThemeMode = 'light' | 'dark'

type AppHeaderProps = {
  themeMode: ThemeMode
  sessionStatus: SessionStatus
  sessionError: string | null
  onToggleTheme: () => void
  onHome: () => void
  onSignOut: () => void
}

export function AppHeader({ themeMode, sessionStatus, sessionError, onToggleTheme, onHome, onSignOut }: AppHeaderProps) {
  const authCaption = sessionStatus.kind === 'signed-in'
    ? sessionStatus.profile.displayName
    : sessionStatus.kind === 'signed-out'
      ? 'Account available'
      : sessionStatus.kind === 'checking'
        ? 'Checking account…'
        : 'Local workspace'

  return (
    <header className="app-header">
      <button className="brand" type="button" onClick={onHome} aria-label="Image Annotation Studio home">
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 36 36" role="img" aria-label="">
            <path d="M7 14V7h7M22 7h7v7M29 22v7h-7M14 29H7v-7" />
            <rect x="12" y="12" width="12" height="12" rx="1.5" />
            <circle cx="18" cy="18" r="2.5" />
          </svg>
        </span>
        <span className="brand-copy"><strong>Image Annotation</strong><span>STUDIO</span></span>
      </button>
      <div className="header-actions">
        <span className="header-caption" title={sessionStatus.kind === 'signed-in' ? 'Connected account' : undefined}>{authCaption}</span>
        <button className="theme-toggle" type="button" onClick={onToggleTheme} aria-label={`Switch to ${themeMode === 'light' ? 'dark' : 'light'} theme`} title={`Switch to ${themeMode === 'light' ? 'dark' : 'light'} theme`}>
          <span aria-hidden="true">{themeMode === 'light' ? '◐' : '☼'}</span>
          <span>{themeMode === 'light' ? 'Light' : 'Dark'}</span>
        </button>
        {sessionStatus.kind === 'signed-out' && <a className="account-action" href="/api/v1/auth/login">Sign in <span aria-hidden="true">↗</span></a>}
        {sessionStatus.kind === 'signed-in' && <button className="account-action" type="button" onClick={onSignOut}>Sign out</button>}
        {sessionStatus.kind === 'local' && <span className="local-account-pill"><i /> Local</span>}
        {sessionStatus.kind === 'checking' && <span className="profile-avatar" aria-label="Checking session">···</span>}
        {sessionStatus.kind === 'signed-in' && <span className="profile-avatar" aria-label={`Signed in as ${sessionStatus.profile.displayName}`}>{initials(sessionStatus.profile.displayName)}</span>}
      </div>
      {sessionError && <p className="session-error-toast" role="alert">{sessionError}</p>}
    </header>
  )
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'IA'
}
