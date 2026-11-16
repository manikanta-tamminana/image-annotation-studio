import type { Annotation } from '../annotations/types'

export type AnnotationSnapshot = {
  annotations: Annotation[]
  selectedAnnotationId: string | null
}

export type AnnotationHistory = {
  present: AnnotationSnapshot
  past: AnnotationSnapshot[]
  future: AnnotationSnapshot[]
}

export type AnnotationHistoryAction =
  | { type: 'commit'; snapshot: AnnotationSnapshot }
  | { type: 'replace'; snapshot: AnnotationSnapshot }
  | { type: 'select'; id: string | null }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset' }

export const initialAnnotationHistory: AnnotationHistory = {
  present: { annotations: [], selectedAnnotationId: null },
  past: [],
  future: [],
}

export function annotationHistoryReducer(
  state: AnnotationHistory,
  action: AnnotationHistoryAction,
): AnnotationHistory {
  switch (action.type) {
    case 'commit':
      return { present: action.snapshot, past: [...state.past, state.present], future: [] }
    case 'replace':
      return { present: action.snapshot, past: [], future: [] }
    case 'select':
      if (state.present.selectedAnnotationId === action.id) return state
      return { ...state, present: { ...state.present, selectedAnnotationId: action.id } }
    case 'undo': {
      if (!state.past.length) return state
      const present = state.past[state.past.length - 1]
      return { present, past: state.past.slice(0, -1), future: [...state.future, state.present] }
    }
    case 'redo': {
      if (!state.future.length) return state
      const present = state.future[state.future.length - 1]
      return { present, past: [...state.past, state.present], future: state.future.slice(0, -1) }
    }
    case 'reset':
      return initialAnnotationHistory
  }
}
