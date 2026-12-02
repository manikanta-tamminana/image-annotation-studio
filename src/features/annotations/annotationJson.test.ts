import { describe, expect, it } from 'vitest'
import { createAnnotationExport, imageDimensionsMatch, parseAnnotationExport } from './annotationJson'
import type { Annotation } from './types'

const annotation: Annotation = {
  id: 'box-1',
  x: 12,
  y: 20,
  width: 30,
  height: 16,
  label: 'Scratch',
}

describe('annotation JSON', () => {
  it('exports and parses image metadata and annotations', () => {
    const exported = createAnnotationExport('sample.png', 100, 80, [annotation])

    expect(parseAnnotationExport(JSON.stringify(exported))).toEqual(exported)
  })

  it('rejects malformed JSON, duplicate IDs, unsafe labels, and out-of-bounds boxes', () => {
    expect(() => parseAnnotationExport('{')).toThrow('not valid JSON')

    const valid = createAnnotationExport('sample.png', 100, 80, [annotation])
    expect(() => parseAnnotationExport(JSON.stringify({ ...valid, annotations: [annotation, annotation] })))
      .toThrow('Duplicate annotation ID')
    expect(() => parseAnnotationExport(JSON.stringify({
      ...valid,
      annotations: [{ ...annotation, label: '///' }],
    }))).toThrow('unsupported label')
    expect(() => parseAnnotationExport(JSON.stringify({
      ...valid,
      annotations: [{ ...annotation, x: 90 }],
    }))).toThrow('extends beyond')
  })

  it('round trips custom project class names', () => {
    const custom = { ...annotation, label: 'Paint damage' }
    expect(parseAnnotationExport(JSON.stringify(createAnnotationExport('sample.png', 100, 80, [custom]))).annotations).toEqual([custom])
  })

  it('matches image dimensions exactly', () => {
    expect(imageDimensionsMatch({ width: 100, height: 80 }, { width: 100, height: 80 })).toBe(true)
    expect(imageDimensionsMatch({ width: 100, height: 80 }, { width: 100, height: 81 })).toBe(false)
  })
})
