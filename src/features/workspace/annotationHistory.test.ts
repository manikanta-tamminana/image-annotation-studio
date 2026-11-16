import { describe, expect, it } from 'vitest'
import { annotationHistoryReducer, initialAnnotationHistory } from './annotationHistory'

const box = { id: 'box-1', x: 1, y: 2, width: 10, height: 12, label: 'Crack' as const }

describe('annotation history', () => {
  it('supports undo and redo, and clears redo history after a new edit', () => {
    const firstEdit = annotationHistoryReducer(initialAnnotationHistory, {
      type: 'commit',
      snapshot: { annotations: [box], selectedAnnotationId: box.id },
    })
    const undone = annotationHistoryReducer(firstEdit, { type: 'undo' })
    expect(undone.present.annotations).toEqual([])
    const redone = annotationHistoryReducer(undone, { type: 'redo' })
    expect(redone.present.annotations).toEqual([box])

    const changed = annotationHistoryReducer(undone, {
      type: 'commit',
      snapshot: { annotations: [box], selectedAnnotationId: box.id },
    })
    expect(changed.future).toEqual([])
    expect(annotationHistoryReducer(changed, { type: 'redo' })).toBe(changed)
  })

  it('replaces imported state without leaving stale undo steps', () => {
    const edited = annotationHistoryReducer(initialAnnotationHistory, {
      type: 'commit', snapshot: { annotations: [box], selectedAnnotationId: box.id },
    })
    const imported = annotationHistoryReducer(edited, {
      type: 'replace', snapshot: { annotations: [], selectedAnnotationId: null },
    })

    expect(imported.past).toEqual([])
    expect(imported.future).toEqual([])
    expect(annotationHistoryReducer(imported, { type: 'undo' })).toBe(imported)
  })
})
