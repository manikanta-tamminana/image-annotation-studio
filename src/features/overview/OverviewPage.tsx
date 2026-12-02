import { useEffect, useState } from 'react'
import { Button } from '@mui/material'
import { loadSession, type SavedSession } from '../persistence/sessionDatabase'

type OverviewPageProps = { onOpenWorkspace: () => void }

export function OverviewPage({ onOpenWorkspace }: OverviewPageProps) {
  const [session, setSession] = useState<SavedSession | null>(null)
  const [loading, setLoading] = useState(true)
  const [storageError, setStorageError] = useState(false)

  useEffect(() => {
    let active = true
    void loadSession().then((saved) => {
      if (active) setSession(saved)
    }).catch(() => {
      if (active) setStorageError(true)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [])

  const annotations = session?.annotations ?? []
  const counts = ['Scratch', 'Crack', 'Defect'].map((label) => ({
    label,
    count: annotations.filter((annotation) => annotation.label === label).length,
  }))

  return (
    <section className="overview-page" aria-labelledby="overview-title">
      <div className="page-heading"><div><p className="eyebrow">YOUR IMAGE WORKSPACE</p><h1 id="overview-title">Overview</h1><p className="workspace-subtitle">A clear view of the work saved in this browser.</p></div><Button variant="contained" disableElevation onClick={onOpenWorkspace}>Open studio <span aria-hidden="true">↗</span></Button></div>
      {storageError && <p className="inline-alert" role="alert">This browser could not read the local session. The annotation workspace is still available.</p>}
      <div className="overview-summary">
        <article className="summary-card"><span className="summary-icon">▧</span><div><p>Active image</p><strong>{loading ? 'Checking…' : session?.filename ?? 'No image yet'}</strong><small>{session ? `${session.width} × ${session.height} source pixels` : 'Upload an image to begin'}</small></div></article>
        <article className="summary-card"><span className="summary-icon summary-icon-accent">⌗</span><div><p>Annotations</p><strong>{loading ? '—' : annotations.length}</strong><small>{annotations.length === 1 ? 'region in this local session' : 'regions in this local session'}</small></div></article>
        <article className="summary-card"><span className="summary-icon summary-icon-warm">◷</span><div><p>Storage</p><strong>{loading ? 'Checking…' : session ? 'On this device' : 'Ready'}</strong><small>IndexedDB · browser-local</small></div></article>
      </div>

      <div className="overview-lower-grid">
        <section className="surface-card current-work-card" aria-labelledby="current-work-title">
          <div className="surface-heading"><div><p className="eyebrow">CONTINUE</p><h2 id="current-work-title">Current work</h2></div><span className="local-badge"><i /> LOCAL SESSION</span></div>
          {session ? <div className="current-work-row"><span className="file-chip">IMG</span><div className="current-work-copy"><strong>{session.filename}</strong><span>{session.width} × {session.height} px · {annotations.length} {annotations.length === 1 ? 'annotation' : 'annotations'}</span></div><Button variant="outlined" size="small" onClick={onOpenWorkspace}>Resume</Button></div> : <div className="overview-empty"><div className="empty-orbit" aria-hidden="true">⌗</div><strong>{loading ? 'Looking for a saved image…' : 'Your canvas is clear.'}</strong><p>{loading ? 'Reading this browser’s local session.' : 'Upload a PNG or JPEG to start a new annotation session.'}</p><Button variant="outlined" size="small" onClick={onOpenWorkspace}>Go to workspace</Button></div>}
        </section>
        <section className="surface-card class-summary-card" aria-labelledby="class-summary-title">
          <div className="surface-heading"><div><p className="eyebrow">LABEL BREAKDOWN</p><h2 id="class-summary-title">Annotation classes</h2></div><span className="summary-count">{annotations.length} total</span></div>
          <div className="class-bars">{counts.map(({ label, count }) => <div className="class-bar-row" key={label}><div className="class-bar-label"><span className={`class-swatch class-swatch-${label.toLowerCase()}`} />{label}<strong>{count}</strong></div><div className="class-bar-track"><span className={`class-bar-fill class-bar-fill-${label.toLowerCase()}`} style={{ width: annotations.length ? `${Math.max(4, count / annotations.length * 100)}%` : '0%' }} /></div></div>)}</div>
          <p className="chart-caption">Counts come from the saved local session. No sample or server metrics are shown.</p>
        </section>
      </div>
      <p className="local-note"><span aria-hidden="true">◉</span> This workspace stores one active image in this browser. Shared projects and datasets are not connected yet.</p>
    </section>
  )
}
