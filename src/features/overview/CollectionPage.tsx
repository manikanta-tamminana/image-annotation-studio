import { useEffect, useState } from 'react'
import { Button } from '@mui/material'
import { loadSession, type SavedSession } from '../persistence/sessionDatabase'

type CollectionKind = 'projects' | 'datasets' | 'analytics'
type CollectionPageProps = { kind: CollectionKind; onOpenWorkspace: () => void }

const pageCopy = {
  projects: { eyebrow: 'ORGANIZE YOUR WORK', title: 'Projects', description: 'A project space for your images, classes, and annotation work.', icon: '▦' },
  datasets: { eyebrow: 'IMAGE COLLECTIONS', title: 'Datasets', description: 'Keep source images together and understand annotation coverage.', icon: '▤' },
  analytics: { eyebrow: 'LOCAL SESSION INSIGHTS', title: 'Analytics', description: 'Explore annotation counts from the active image in this browser.', icon: '⌁' },
} satisfies Record<CollectionKind, { eyebrow: string; title: string; description: string; icon: string }>

export function CollectionPage({ kind, onOpenWorkspace }: CollectionPageProps) {
  const [session, setSession] = useState<SavedSession | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    void loadSession().then((saved) => { if (active) setSession(saved) }).catch(() => undefined).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const copy = pageCopy[kind]
  const counts = ['Scratch', 'Crack', 'Defect'].map((label) => ({ label, count: session?.annotations.filter((item) => item.label === label).length ?? 0 }))

  return (
    <section className="collection-page" aria-labelledby="collection-title">
      <div className="page-heading"><div><p className="eyebrow">{copy.eyebrow}</p><h1 id="collection-title">{copy.title}</h1><p className="workspace-subtitle">{copy.description}</p></div>{kind !== 'analytics' && <span className="local-badge"><i /> NOT CONNECTED</span>}</div>
      {kind === 'analytics' ? (
        <>
          <div className="analytics-summary"><article className="summary-card"><span className="summary-icon">▧</span><div><p>Source images</p><strong>{loading ? '—' : session ? '1' : '0'}</strong><small>Current browser session</small></div></article><article className="summary-card"><span className="summary-icon summary-icon-accent">⌗</span><div><p>Bounding boxes</p><strong>{loading ? '—' : session?.annotations.length ?? 0}</strong><small>Saved local annotations</small></div></article><article className="summary-card"><span className="summary-icon summary-icon-warm">◉</span><div><p>Classes in use</p><strong>{loading ? '—' : counts.filter((item) => item.count > 0).length}</strong><small>From the active image</small></div></article></div>
          <section className="surface-card analytics-chart" aria-labelledby="analytics-chart-title"><div className="surface-heading"><div><p className="eyebrow">CURRENT IMAGE</p><h2 id="analytics-chart-title">Boxes by class</h2></div><span className="summary-count">{session?.filename ?? 'No image loaded'}</span></div>{session ? <div className="class-bars class-bars-large">{counts.map(({ label, count }) => <div className="class-bar-row" key={label}><div className="class-bar-label"><span className={`class-swatch class-swatch-${label.toLowerCase()}`} />{label}<strong>{count}</strong></div><div className="class-bar-track"><span className={`class-bar-fill class-bar-fill-${label.toLowerCase()}`} style={{ width: session.annotations.length ? `${Math.max(0, count / session.annotations.length * 100)}%` : '0%' }} /></div></div>)}</div> : <div className="overview-empty"><div className="empty-orbit" aria-hidden="true">⌁</div><strong>No local annotations to chart</strong><p>Upload an image and add bounding boxes to see counts here.</p><Button variant="outlined" size="small" onClick={onOpenWorkspace}>Open workspace</Button></div>}<p className="chart-caption">This view reports only the active local image. It does not represent project or dataset analytics.</p></section>
        </>
      ) : (
        <section className="surface-card collection-empty" aria-labelledby="collection-empty-title"><div className="collection-illustration" aria-hidden="true"><span>{copy.icon}</span><i /><b /></div><div className="collection-empty-copy"><p className="eyebrow">LOCAL-FIRST WORKSPACE</p><h2 id="collection-empty-title">{kind === 'projects' ? 'Your project space is ready to grow.' : 'Your image collection starts in the studio.'}</h2><p>The current app stores one active image and its annotations in this browser. Shared {kind} require backend APIs that are not connected yet, so this page does not show sample records.</p>{session && <div className="saved-image-callout"><span className="file-chip">IMG</span><span><strong>{session.filename}</strong><small>{session.width} × {session.height} px · local session only</small></span></div>}<Button variant="contained" disableElevation onClick={onOpenWorkspace}>{session ? 'Continue annotation' : 'Open annotation studio'} <span aria-hidden="true">↗</span></Button></div><span className="concept-label">SERVER WORKSPACE · NOT CONNECTED</span></section>
      )}
    </section>
  )
}
