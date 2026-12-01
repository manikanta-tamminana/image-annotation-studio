import { describe, expect, it } from 'vitest'
import {
  AnnotationValidationError,
  LEGACY_ANNOTATION_CLASSES,
  mapLegacyLabelToClassId,
  validateAnnotationSet,
  validateSourceSha256,
} from './annotationValidation.js'

const dimensions = { width: 640, height: 480 }
const classes = new Set(['class-scratch', 'class-crack'])

const validBox = {
  id: 'box-1',
  classId: 'class-crack',
  x: 24,
  y: 32,
  width: 120,
  height: 90,
}

describe('validateAnnotationSet', () => {
  it('accepts a valid source-pixel annotation and returns only contract fields', () => {
    const input = [{ ...validBox, clientOnly: 'must not persist' }]

    expect(validateAnnotationSet(input, dimensions, classes)).toEqual([validBox])
    expect(input[0]).toHaveProperty('clientOnly')
  })

  it('accepts an empty annotation set', () => {
    expect(validateAnnotationSet([], dimensions, classes)).toEqual([])
  })

  it('allows fractional image-pixel coordinates while keeping them in bounds', () => {
    expect(validateAnnotationSet([
      { ...validBox, x: 0.25, y: 4.5, width: 639.75, height: 475.5 },
    ], dimensions, classes)[0]).toMatchObject({ x: 0.25, y: 4.5 })
  })

  it('rejects a non-array payload', () => {
    expect(() => validateAnnotationSet({}, dimensions, classes)).toThrow('Annotations must be an array.')
  })

  it('rejects duplicate IDs', () => {
    expect(() => validateAnnotationSet([validBox, validBox], dimensions, classes))
      .toThrow('Annotation IDs must be unique')
  })

  it('rejects a class that is not owned by the project', () => {
    const error = captureValidationError(() => validateAnnotationSet([
      { ...validBox, classId: 'class-from-another-project' },
    ], dimensions, classes))
    expect(error.path).toBe('annotations[0].classId')
  })

  it('rejects non-finite coordinates and invalid dimensions', () => {
    expect(() => validateAnnotationSet([{ ...validBox, x: Number.NaN }], dimensions, classes))
      .toThrow('Coordinates must be finite numbers.')
    expect(() => validateAnnotationSet([], { width: 0, height: 480 }, classes))
      .toThrow('Image width must be a positive safe integer.')
  })

  it('rejects negative origins, zero-sized boxes, and boxes outside the image', () => {
    for (const bounds of [
      { x: -1, y: 0, width: 1, height: 1 },
      { x: 0, y: 0, width: 0, height: 1 },
      { x: 630, y: 0, width: 11, height: 1 },
      { x: 0, y: 470, width: 1, height: 11 },
    ]) {
      expect(() => validateAnnotationSet([{ ...validBox, ...bounds }], dimensions, classes)).toThrow(AnnotationValidationError)
    }
  })
})

describe('mapLegacyLabelToClassId', () => {
  const projectClasses = LEGACY_ANNOTATION_CLASSES.map((annotationClass, index) => ({
    id: `class-${index + 1}`,
    name: annotationClass.label,
  }))

  it('maps each existing frontend label to its project-owned class ID', () => {
    expect(LEGACY_ANNOTATION_CLASSES.map(({ label }) => (
      mapLegacyLabelToClassId(label, projectClasses)
    ))).toEqual(['class-1', 'class-2', 'class-3'])
  })

  it('matches case-insensitively but does not map archived classes', () => {
    expect(mapLegacyLabelToClassId(' crack ', projectClasses)).toBe('class-2')
    expect(() => mapLegacyLabelToClassId('Crack', [
      { id: 'class-2', name: 'Crack', archivedAt: '2026-01-01T00:00:00.000Z' },
    ])).toThrow('no matching active project class')
  })

  it('rejects unknown legacy labels with a path so imports can request explicit mapping', () => {
    const error = captureValidationError(() => mapLegacyLabelToClassId(
      'Unrecognized category',
      projectClasses,
      'annotations[4].label',
    ))
    expect(error.path).toBe('annotations[4].label')
    expect(error.message).not.toContain('Unrecognized category')
  })
})

describe('validateSourceSha256', () => {
  it('accepts a fixed-format lowercase SHA-256 digest', () => {
    const digest = 'a'.repeat(64)
    expect(validateSourceSha256(digest)).toBe(digest)
  })

  it.each(['a'.repeat(63), 'A'.repeat(64), 'g'.repeat(64), ''])('rejects malformed digest %s', (digest) => {
    expect(() => validateSourceSha256(digest)).toThrow('64-character lowercase SHA-256')
  })
})

function captureValidationError(callback: () => unknown): AnnotationValidationError {
  try {
    callback()
  } catch (error) {
    if (error instanceof AnnotationValidationError) return error
    throw error
  }
  throw new Error('Expected AnnotationValidationError')
}
