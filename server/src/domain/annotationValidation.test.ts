import { describe, expect, it } from 'vitest'
import { AnnotationValidationError, validateAnnotationSet } from './annotationValidation.js'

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

function captureValidationError(callback: () => unknown): AnnotationValidationError {
  try {
    callback()
  } catch (error) {
    if (error instanceof AnnotationValidationError) return error
    throw error
  }
  throw new Error('Expected AnnotationValidationError')
}
