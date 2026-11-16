export type AnnotationLabel = 'Scratch' | 'Crack' | 'Defect'

export type Annotation = {
  id: string
  x: number
  y: number
  width: number
  height: number
  label: AnnotationLabel
}

export type AnnotationBounds = Pick<Annotation, 'x' | 'y' | 'width' | 'height'>

export const ANNOTATION_LABELS: AnnotationLabel[] = ['Scratch', 'Crack', 'Defect']

export const ANNOTATION_COLORS: Record<AnnotationLabel, string> = {
  Scratch: '#e27636',
  Crack: '#bd4e71',
  Defect: '#277ca8',
}
