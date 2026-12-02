import { useCallback, useEffect, useMemo, useState } from 'react'
import { CssBaseline, ThemeProvider, createTheme } from '@mui/material'
import { AppHeader, type ThemeMode } from './components/layout/AppHeader'
import { AppSidebar, type AppSection } from './components/layout/AppSidebar'
import { LandingPage } from './features/landing/LandingPage'
import { OverviewPage } from './features/overview/OverviewPage'
import { CollectionPage } from './features/overview/CollectionPage'
import { Workspace } from './features/workspace/Workspace'
import { logoutSession, readSessionStatus, type SessionStatus } from './features/auth/sessionClient'
import type { AnnotationClassSummary, ImageSummary } from './features/auth/resourceClient'

export type RemoteWorkspaceImage = { image: ImageSummary; classes: AnnotationClassSummary[] }

function readSavedTheme(): ThemeMode {
  try {
    return window.localStorage.getItem('ias-theme') === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

function readInitialSection(): AppSection {
  const hash = window.location.hash.replace(/^#/, '')
  const knownSections: AppSection[] = ['landing', 'overview', 'workspace', 'projects', 'datasets', 'analytics']
  if (hash === 'home' || !hash) return 'landing'
  return knownSections.includes(hash as AppSection) ? hash as AppSection : 'landing'
}

export default function App() {
  const [themeMode, setThemeMode] = useState<ThemeMode>(readSavedTheme)
  const [section, setSection] = useState<AppSection>(readInitialSection)
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>({ kind: 'checking' })
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [remoteImage, setRemoteImage] = useState<RemoteWorkspaceImage | null>(null)
  const handleSessionExpired = useCallback(() => setSessionStatus({ kind: 'signed-out' }), [])

  useEffect(() => {
    document.documentElement.dataset.theme = themeMode
    try {
      window.localStorage.setItem('ias-theme', themeMode)
    } catch {
      // The app remains usable when browser storage is unavailable.
    }
  }, [themeMode])

  useEffect(() => {
    let active = true
    void readSessionStatus().then((status) => { if (active) setSessionStatus(status) })
    return () => { active = false }
  }, [])

  const theme = useMemo(() => createTheme({
    palette: {
      mode: themeMode,
      primary: { main: themeMode === 'dark' ? '#79d3c3' : '#176e63' },
      error: { main: themeMode === 'dark' ? '#ff8b80' : '#b3443d' },
      background: {
        default: themeMode === 'dark' ? '#101817' : '#f5f4ef',
        paper: themeMode === 'dark' ? '#17211f' : '#fffefa',
      },
      text: {
        primary: themeMode === 'dark' ? '#edf3ef' : '#1f2b28',
        secondary: themeMode === 'dark' ? '#a1b1ab' : '#66736d',
      },
      divider: themeMode === 'dark' ? '#2b3935' : '#e2e5de',
    },
    typography: { fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif', button: { textTransform: 'none', fontWeight: 600 } },
    shape: { borderRadius: 12 },
  }), [themeMode])

  function navigate(nextSection: AppSection) {
    if (nextSection !== 'workspace') setRemoteImage(null)
    setSection(nextSection)
    window.history.replaceState(null, '', nextSection === 'landing' ? '#home' : `#${nextSection}`)
    const reducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' })
  }

  async function handleSignOut() {
    setSessionError(null)
    try {
      await logoutSession()
      setSessionStatus({ kind: 'signed-out' })
    } catch (cause) {
      setSessionError(cause instanceof Error ? cause.message : 'Could not sign out. Try again.')
    }
  }

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <div className={`app-shell${section === 'landing' ? ' app-shell-landing' : ''}`}>
        <AppHeader themeMode={themeMode} sessionStatus={sessionStatus} sessionError={sessionError} onSignOut={handleSignOut} onToggleTheme={() => setThemeMode((current) => current === 'light' ? 'dark' : 'light')} onHome={() => navigate('landing')} />
        {section === 'landing' ? (
          <main id="main-content"><LandingPage onOpenWorkspace={() => navigate('workspace')} onOpenOverview={() => navigate('overview')} /></main>
        ) : (
          <div className="app-body">
            <AppSidebar activeSection={section} onNavigate={navigate} />
            <main className="main-content" id="main-content" key={section}>
              {section === 'workspace' && <Workspace remoteImage={remoteImage} onSessionExpired={handleSessionExpired} />}
              {section === 'overview' && <OverviewPage onOpenWorkspace={() => navigate('workspace')} />}
              {section === 'projects' && <CollectionPage kind="projects" sessionStatus={sessionStatus} onOpenWorkspace={() => { setRemoteImage(null); navigate('workspace') }} onOpenProjects={() => navigate('projects')} onSessionExpired={handleSessionExpired} onOpenImage={(image, classes) => { setRemoteImage({ image, classes }); navigate('workspace') }} />}
              {section === 'datasets' && <CollectionPage kind="datasets" sessionStatus={sessionStatus} onOpenWorkspace={() => { setRemoteImage(null); navigate('workspace') }} onOpenProjects={() => navigate('projects')} onSessionExpired={handleSessionExpired} onOpenImage={(image, classes) => { setRemoteImage({ image, classes }); navigate('workspace') }} />}
              {section === 'analytics' && <CollectionPage kind="analytics" sessionStatus={sessionStatus} onOpenWorkspace={() => { setRemoteImage(null); navigate('workspace') }} onOpenProjects={() => navigate('projects')} onSessionExpired={handleSessionExpired} onOpenImage={() => undefined} />}
            </main>
          </div>
        )}
      </div>
    </ThemeProvider>
  )
}
