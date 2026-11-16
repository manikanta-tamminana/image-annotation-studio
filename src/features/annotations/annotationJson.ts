import { ANNOTATION_LABELS, type Annotation, type AnnotationLabel } from './types'

export const ANNOTATION_SCHEMA_VERSION = 1

export type AnnotationExport = {
  schemaVersion: typeof ANNOTATION_SCHEMA_VERSION
  image: { filename: string; width: number; height: number }
  annotations: Annotation[]
}

export function createAnnotationExport(
  filename: string,
  width: number,
  height: number,
  annotations: Annotation[],
): AnnotationExport {
  return {
    schemaVersion: ANNOTATION_SCHEMA_VERSION,
    image: { filename, width, height },
    annotations: annotations.map((annotation) => ({ ...annotation })),
  }
}

export function imageDimensionsMatch(
  first: { width: number; height: number },
  second: { width: number; height: number },
): boolean {
  return first.width === second.width && first.height === second.height
}

export function parseAnnotationExport(json: string): AnnotationExport {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    throw new Error('The selected file is not valid JSON.')
  }

  if (!isRecord(value)) throw new Error('The JSON root must be an object.')
  if (value.schemaVersion !== ANNOTATION_SCHEMA_VERSION) {
    throw new Error(`Unsupported schema version. Expected version ${ANNOTATION_SCHEMA_VERSION}.`)
  }
  if (!isRecord(value.image)) throw new Error('The JSON must include image metadata.')

  const { filename, width, height } = value.image
  if (typeof filename !== 'string' || !filename.trim()) throw new Error('Image filename must be a non-empty string.')
  if (!isPositiveFiniteNumber(width) || !isPositiveFiniteNumber(height)) {
    throw new Error('Image width and height must be positive finite numbers.')
  }
  if (!Array.isArray(value.annotations)) throw new Error('Annotations must be an array.')

  const ids = new Set<string>()
  const annotations = value.annotations.map((item, index): Annotation => {
    if (!isRecord(item)) throw new Error(`Annotation ${index + 1} must be an object.`)
    const { id, x, y, width: boxWidth, height: boxHeight, label } = item
    if (typeof id !== 'string' || !id.trim()) throw new Error(`Annotation ${index + 1} has an invalid ID.`)
    if (ids.has(id)) throw new Error(`Duplicate annotation ID: ${id}.`)
    ids.add(id)

    if (
      !isFiniteNumber(x)
      || !isFiniteNumber(y)
      || !isFiniteNumber(boxWidth)
      || !isFiniteNumber(boxHeight)
    ) {
      throw new Error(`Annotation ${id} has non-numeric or non-finite coordinates.`)
    }
    if (x < 0 || y < 0 || boxWidth <= 0 || boxHeight <= 0) {
      throw new Error(`Annotation ${id} must have non-negative coordinates and positive dimensions.`)
    }
    if (x + boxWidth > width || y + boxHeight > height) {
      throw new Error(`Annotation ${id} extends beyond the image dimensions.`)
    }
    if (!isAnnotationLabel(label)) throw new Error(`Annotation ${id} has an unsupported label.`)

    return { id, x, y, width: boxWidth, height: boxHeight, label }
  })

  return {
    schemaVersion: ANNOTATION_SCHEMA_VERSION,
    image: { filename: filename.trim(), width, height },
    annotations,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0
}

function isAnnotationLabel(value: unknown): value is AnnotationLabel {
  return typeof value === 'string' && ANNOTATION_LABELS.includes(value as AnnotationLabel)
}
