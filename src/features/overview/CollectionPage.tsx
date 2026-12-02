import { useEffect, useState } from 'react'
import { Button } from '@mui/material'
import { loadSession, type SavedSession } from '../persistence/sessionDatabase'
import type { SessionStatus } from '../auth/sessionClient'
import type { AnnotationClassSummary, ImageSummary } from '../auth/resourceClient'
import { ResourceAccessState, ResourceCollection } from './ResourceCollection'

type CollectionKind = 'projects' | 'datasets' | 'analytics'
type CollectionPageProps = {
  kind: CollectionKind
  sessionStatus: SessionStatus
  onOpenWorkspace: () => void
  onOpenProjects: () => void
  onSessionExpired: () => void
  onOpenImage: (image: ImageSummary, classes: AnnotationClassSummary[]) => void
}

const pageCopy = {
  projects: { eyebrow: 'ORGANIZE YOUR WORK', title: 'Projects', description: 'Projects group image collections and the labels used to annotate them.' },
  datasets: { eyebrow: 'IMAGE COLLECTIONS', title: 'Datasets', description: 'Datasets keep related source images together for an annotation workflow.' },
  analytics: { eyebrow: 'LOCAL SESSION INSIGHTS', title: 'Analytics', description: 'Explore annotation counts from the active image in this browser.' },
} satisfies Record<CollectionKind, { eyebrow: string; title: string; description: string }>

export function CollectionPage({ kind, sessionStatus, onOpenWorkspace, onOpenProjects, onSessionExpired, onOpenImage }: CollectionPageProps) {
  const [session, setSession] = useState<SavedSession | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    void loadSession().then((saved) => { if (active) setSession(saved) }).catch(() => undefined).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  if (kind !== 'analytics') {
    if (sessionStatus.kind === 'signed-in') {
      return <ResourceCollection kind={kind} sessionStatus={sessionStatus} onOpenWorkspace={onOpenWorkspace} onOpenProjects={onOpenProjects} onSessionExpired={onSessionExpired} onOpenImage={onOpenImage} />
    }
    const copy = pageCopy[kind]
    return (
      <section className="collection-page" aria-labelledby="collection-title">
        <div className="page-heading"><div><p className="eyebrow">{copy.eyebrow}</p><h1 id="collection-title">{copy.title}</h1><p className="workspace-subtitle">{copy.description}</p></div><span className="local-badge"><i /> LOCAL FIRST</span></div>
        <ResourceAccessState sessionStatus={sessionStatus} />
        <div className="resource-footer-actions"><button type="button" className="resource-text-action" onClick={onOpenWorkspace}>Open local annotation studio</button></div>
      </section>
    )
  }

  const counts = ['Scratch', 'Crack', 'Defect'].map((label) => ({ label, count: session?.annotations.filter((item) => item.label === label).length ?? 0 }))
  return (
    <section className="collection-page" aria-labelledby="collection-title">
      <div className="page-heading"><div><p className="eyebrow">{pageCopy.analytics.eyebrow}</p><h1 id="collection-title">{pageCopy.analytics.title}</h1><p className="workspace-subtitle">{pageCopy.analytics.description}</p></div></div>
      <div className="analytics-summary"><article className="summary-card"><span className="summary-icon">▧</span><div><p>Source images</p><strong>{loading ? '—' : session ? '1' : '0'}</strong><small>Current browser session</small></div></article><article className="summary-card"><span className="summary-icon summary-icon-accent">⌗</span><div><p>Bounding boxes</p><strong>{loading ? '—' : session?.annotations.length ?? 0}</strong><small>Saved local annotations</small></div></article><article className="summary-card"><span className="summary-icon summary-icon-warm">◉</span><div><p>Classes in use</p><strong>{loading ? '—' : counts.filter((item) => item.count > 0).length}</strong><small>From the active image</small></div></article></div>
      <section className="surface-card analytics-chart" aria-labelledby="analytics-chart-title"><div className="surface-heading"><div><p className="eyebrow">CURRENT IMAGE</p><h2 id="analytics-chart-title">Boxes by class</h2></div><span className="summary-count">{session?.filename ?? 'No image loaded'}</span></div>{session ? <div className="class-bars class-bars-large">{counts.map(({ label, count }) => <div className="class-bar-row" key={label}><div className="class-bar-label"><span className={`class-swatch class-swatch-${label.toLowerCase()}`} />{label}<strong>{count}</strong></div><div className="class-bar-track"><span className={`class-bar-fill class-bar-fill-${label.toLowerCase()}`} style={{ width: session.annotations.length ? `${Math.max(0, count / session.annotations.length * 100)}%` : '0%' }} /></div></div>)}</div> : <div className="overview-empty"><div className="empty-orbit" aria-hidden="true">⌁</div><strong>No local annotations to chart</strong><p>Upload an image and add bounding boxes to see counts here.</p><Button variant="outlined" size="small" onClick={onOpenWorkspace}>Open workspace</Button></div>}<p className="chart-caption">This view reports only the active local image. It does not represent project or dataset analytics.</p></section>
    </section>
  )
}
