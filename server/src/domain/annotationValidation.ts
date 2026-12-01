/** Annotation write payload accepted by the proposed API. Geometry stays in source-image pixels. */
export type AnnotationWrite = {
  id: string
  classId: string
  x: number
  y: number
  width: number
  height: number
}

export type ImageDimensions = { width: number; height: number }
export type ProjectAnnotationClass = { id: string; name: string; archivedAt?: string | null }

export const LEGACY_ANNOTATION_CLASSES = [
  { label: 'Scratch', color: '#e27636' },
  { label: 'Crack', color: '#bd4e71' },
  { label: 'Defect', color: '#277ca8' },
] as const

export class AnnotationValidationError extends Error {
  readonly code = 'VALIDATION_ERROR'

  constructor(
    message: string,
    readonly path: string,
  ) {
    super(message)
    this.name = 'AnnotationValidationError'
  }
}

export function validateSourceSha256(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
    throw new AnnotationValidationError(
      'Source checksum must be a 64-character lowercase SHA-256 hex digest.',
      'sourceSha256',
    )
  }
  return value
}

/** Map an existing frontend label to a stable, active class ID in the same project. */
export function mapLegacyLabelToClassId(
  value: unknown,
  projectClasses: readonly ProjectAnnotationClass[],
  path = 'label',
): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AnnotationValidationError('Legacy label must be a non-empty string.', path)
  }

  const label = value.trim().toLowerCase()
  const matchingClass = projectClasses.find((annotationClass) => (
    !annotationClass.archivedAt
    && annotationClass.name.trim().toLowerCase() === label
  ))
  if (!matchingClass) {
    throw new AnnotationValidationError(
      'Legacy label has no matching active project class; map it explicitly before importing.',
      path,
    )
  }
  if (!matchingClass.id.trim()) {
    throw new AnnotationValidationError('Project class ID must be non-empty.', path)
  }
  return matchingClass.id
}

/**
 * Validate an untrusted annotation array before persistence.
 * The caller supplies class IDs loaded from the authorized project so that a client
 * cannot attach a box to a class from another project.
 */
export function validateAnnotationSet(
  value: unknown,
  dimensions: ImageDimensions,
  allowedClassIds: ReadonlySet<string>,
): AnnotationWrite[] {
  validateDimensions(dimensions)
  if (!Array.isArray(value)) {
    throw new AnnotationValidationError('Annotations must be an array.', 'annotations')
  }

  const ids = new Set<string>()
  return value.map((item: unknown, index: number) => {
    const path = `annotations[${index}]`
    if (!isRecord(item)) {
      throw new AnnotationValidationError('Annotation must be an object.', path)
    }

    const { id, classId, x, y, width, height } = item
    if (typeof id !== 'string' || !id.trim()) {
      throw new AnnotationValidationError('ID must be a non-empty string.', `${path}.id`)
    }
    if (ids.has(id)) {
      throw new AnnotationValidationError('Annotation IDs must be unique within an image.', `${path}.id`)
    }
    ids.add(id)

    if (typeof classId !== 'string' || !classId.trim()) {
      throw new AnnotationValidationError('Class ID must be a non-empty string.', `${path}.classId`)
    }
    if (!allowedClassIds.has(classId)) {
      throw new AnnotationValidationError('Class does not belong to this project.', `${path}.classId`)
    }

    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(width) || !isFiniteNumber(height)) {
      throw new AnnotationValidationError('Coordinates must be finite numbers.', path)
    }
    if (x < 0 || y < 0 || width <= 0 || height <= 0) {
      throw new AnnotationValidationError('Coordinates must be non-negative and dimensions must be positive.', path)
    }
    if (x + width > dimensions.width || y + height > dimensions.height) {
      throw new AnnotationValidationError('Annotation extends beyond the source image.', path)
    }

    // Return a fresh, explicitly shaped object. Unknown client properties never flow to persistence.
    return { id, classId, x, y, width, height }
  })
}

function validateDimensions(dimensions: ImageDimensions): void {
  if (!Number.isSafeInteger(dimensions.width) || dimensions.width <= 0) {
    throw new AnnotationValidationError('Image width must be a positive safe integer.', 'image.width')
  }
  if (!Number.isSafeInteger(dimensions.height) || dimensions.height <= 0) {
    throw new AnnotationValidationError('Image height must be a positive safe integer.', 'image.height')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
