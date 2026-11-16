import { Button } from '@mui/material'

export function AppHeader() {
  return (
    <header className="app-header">
      <a className="brand flex items-center gap-3" href="#workspace" aria-label="Image Annotation Studio home">
        <span className="brand-mark" aria-hidden="true">IA</span>
        <span>Image Annotation Studio</span>
      </a>
      <div className="header-actions">
        <span className="header-caption">Phase 4 · Zoom and pan</span>
        <Button variant="contained" disableElevation size="small" disabled>New project</Button>
      </div>
    </header>
  )
}
