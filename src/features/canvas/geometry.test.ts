import { describe, expect, it } from 'vitest'
import { getBounds, getOppositeCorner, moveBounds, resizeBounds } from './geometry'

describe('annotation geometry', () => {
  it('normalizes a drag in any direction', () => {
    expect(getBounds({ x: 40, y: 50 }, { x: 10, y: 20 }))
      .toEqual({ x: 10, y: 20, width: 30, height: 30 })
  })

  it('moves a box and clamps it inside the image', () => {
    const origin = { x: 20, y: 30, width: 25, height: 15 }
    expect(moveBounds(origin, { x: 20, y: 30 }, { x: 90, y: 75 }, 100, 80))
      .toEqual({ x: 75, y: 65, width: 25, height: 15 })
  })

  it('resizes from each corner while keeping the opposite corner fixed', () => {
    const box = { id: 'box-1', x: 20, y: 30, width: 25, height: 15, label: 'Scratch' as const }
    const fixed = getOppositeCorner(box, 'se')
    expect(resizeBounds('se', fixed, { x: 90, y: 75 }, 100, 80))
      .toEqual({ x: 20, y: 30, width: 70, height: 45 })
    expect(resizeBounds('se', fixed, { x: 0, y: 0 }, 100, 80))
      .toEqual({ x: 20, y: 30, width: 1, height: 1 })
  })
})
