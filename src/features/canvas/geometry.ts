import type { Annotation, AnnotationBounds } from '../annotations/types'

export type Point = { x: number; y: number }
export type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se'

const MIN_ANNOTATION_SIZE_PIXELS = 1

export function boundsOf(annotation: Annotation): AnnotationBounds {
  return { x: annotation.x, y: annotation.y, width: annotation.width, height: annotation.height }
}

export function getOppositeCorner(annotation: Annotation, handle: ResizeHandle): Point {
  switch (handle) {
    case 'nw': return { x: annotation.x + annotation.width, y: annotation.y + annotation.height }
    case 'ne': return { x: annotation.x, y: annotation.y + annotation.height }
    case 'sw': return { x: annotation.x + annotation.width, y: annotation.y }
    case 'se': return { x: annotation.x, y: annotation.y }
  }
}

export function moveBounds(
  origin: AnnotationBounds,
  start: Point,
  pointer: Point,
  imageWidth: number,
  imageHeight: number,
): AnnotationBounds {
  return {
    ...origin,
    x: clamp(origin.x + pointer.x - start.x, 0, Math.max(0, imageWidth - origin.width)),
    y: clamp(origin.y + pointer.y - start.y, 0, Math.max(0, imageHeight - origin.height)),
  }
}

export function resizeBounds(
  handle: ResizeHandle,
  fixed: Point,
  pointer: Point,
  imageWidth: number,
  imageHeight: number,
): AnnotationBounds {
  const minLeftWidth = Math.min(MIN_ANNOTATION_SIZE_PIXELS, fixed.x)
  const minRightWidth = Math.min(MIN_ANNOTATION_SIZE_PIXELS, Math.max(0, imageWidth - fixed.x))
  const minTopHeight = Math.min(MIN_ANNOTATION_SIZE_PIXELS, fixed.y)
  const minBottomHeight = Math.min(MIN_ANNOTATION_SIZE_PIXELS, Math.max(0, imageHeight - fixed.y))

  switch (handle) {
    case 'nw': {
      const x = clamp(pointer.x, 0, Math.max(0, fixed.x - minLeftWidth))
      const y = clamp(pointer.y, 0, Math.max(0, fixed.y - minTopHeight))
      return { x, y, width: fixed.x - x, height: fixed.y - y }
    }
    case 'ne': {
      const right = clamp(pointer.x, Math.min(imageWidth, fixed.x + minRightWidth), imageWidth)
      const y = clamp(pointer.y, 0, Math.max(0, fixed.y - minTopHeight))
      return { x: fixed.x, y, width: right - fixed.x, height: fixed.y - y }
    }
    case 'sw': {
      const x = clamp(pointer.x, 0, Math.max(0, fixed.x - minLeftWidth))
      const bottom = clamp(pointer.y, Math.min(imageHeight, fixed.y + minBottomHeight), imageHeight)
      return { x, y: fixed.y, width: fixed.x - x, height: bottom - fixed.y }
    }
    case 'se': {
      const right = clamp(pointer.x, Math.min(imageWidth, fixed.x + minRightWidth), imageWidth)
      const bottom = clamp(pointer.y, Math.min(imageHeight, fixed.y + minBottomHeight), imageHeight)
      return { x: fixed.x, y: fixed.y, width: right - fixed.x, height: bottom - fixed.y }
    }
  }
}

export function getBounds(start: Point, end: Point): AnnotationBounds {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}
