import { Button } from '@mui/material'
import { ANNOTATION_LABELS, type Annotation, type AnnotationLabel } from './types'

type AnnotationPanelProps = {
  annotations: Annotation[]
  selectedAnnotationId: string | null
  activeLabel: AnnotationLabel
  onLabelChange: (label: AnnotationLabel) => void
  onSelect: (id: string) => void
  onDeleteSelected: () => void
  onUndo: () => void
  onRedo: () => void
  canUndo: boolean
  canRedo: boolean
  availableLabels?: string[]
  labelColors?: Record<string, string>
}

export function AnnotationPanel({
  annotations,
  selectedAnnotationId,
  activeLabel,
  onLabelChange,
  onSelect,
  onDeleteSelected,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  availableLabels = ANNOTATION_LABELS,
  labelColors = {},
}: AnnotationPanelProps) {
  return (
    <section className="annotation-panel" aria-labelledby="annotation-panel-title">
      <div className="annotation-panel-header">
        <div>
          <h2 id="annotation-panel-title">Annotations</h2>
          <p>{annotations.length} {annotations.length === 1 ? 'box' : 'boxes'}</p>
        </div>
        <div className="annotation-panel-actions">
          <Button variant="outlined" size="small" onClick={onUndo} disabled={!canUndo}>Undo</Button>
          <Button variant="outlined" size="small" onClick={onRedo} disabled={!canRedo}>Redo</Button>
          <label className="label-picker">
            <span>New box label</span>
            <select
              value={activeLabel}
              onChange={(event) => onLabelChange(event.target.value as AnnotationLabel)}
            >
              {availableLabels.map((label) => <option key={label} value={label}>{label}</option>)}
            </select>
          </label>
          <Button
            variant="outlined"
            size="small"
            color="error"
            onClick={onDeleteSelected}
            disabled={!selectedAnnotationId}
          >
            Delete selected
          </Button>
        </div>
      </div>

      {annotations.length === 0 ? (
        <p className="annotation-empty">Choose a label, then drag on the image to add a box.</p>
      ) : (
        <ul className="annotation-list">
          {annotations.map((annotation) => (
            <li key={annotation.id}>
              <button
                className={`annotation-row${annotation.id === selectedAnnotationId ? ' annotation-row-selected' : ''}`}
                type="button"
                aria-pressed={annotation.id === selectedAnnotationId}
                onClick={() => onSelect(annotation.id)}
              >
                <span className={`annotation-color label-${annotation.label.toLowerCase()}`} style={{ backgroundColor: labelColors[annotation.label] }} aria-hidden="true" />
                <span className="annotation-row-content">
                  <span className="annotation-row-label">{annotation.label}</span>
                  <span className="annotation-row-bounds">
                    x {Math.round(annotation.x)} · y {Math.round(annotation.y)} · {Math.round(annotation.width)} × {Math.round(annotation.height)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
