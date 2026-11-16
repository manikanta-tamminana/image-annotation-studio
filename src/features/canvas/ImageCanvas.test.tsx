import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Annotation } from '../annotations/types'
import { ImageCanvas } from './ImageCanvas'

const box: Annotation = { id: 'box-1', x: 20, y: 20, width: 20, height: 20, label: 'Scratch' }
const createImage = () => Object.defineProperties({}, {
  naturalWidth: { value: 100 }, naturalHeight: { value: 80 },
}) as HTMLImageElement

describe('ImageCanvas interactions', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(), drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), strokeRect: vi.fn(),
      fillRect: vi.fn(), setLineDash: vi.fn(), measureText: () => ({ width: 30 }), fillText: vi.fn(),
      beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    } as unknown as CanvasRenderingContext2D)
    HTMLCanvasElement.prototype.setPointerCapture = vi.fn()
    HTMLCanvasElement.prototype.hasPointerCapture = vi.fn(() => false)
    HTMLCanvasElement.prototype.releasePointerCapture = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      private callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) { this.callback = callback }
      observe() { this.callback([], this as unknown as ResizeObserver) }
      disconnect() {}
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('canvas-frame') ? 200 : 0 })
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.classList.contains('canvas-frame') ? 160 : 0 })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('canvas-frame')) return new DOMRect(0, 0, 200, 160)
      if (this instanceof HTMLCanvasElement) return new DOMRect(10, 20, Number.parseFloat(this.style.width) || 100, Number.parseFloat(this.style.height) || 80)
      return new DOMRect(0, 0, 0, 0)
    })
  })

  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

  function renderCanvas(annotations: Annotation[] = [], selectedAnnotationId: string | null = null) {
    const onCreateAnnotation = vi.fn()
    const onUpdateAnnotation = vi.fn()
    const onSelectAnnotation = vi.fn()
    const view = render(<ImageCanvas image={createImage()} filename="sample.png" annotations={annotations}
      selectedAnnotationId={selectedAnnotationId} activeLabel="Scratch"
      onCreateAnnotation={onCreateAnnotation} onUpdateAnnotation={onUpdateAnnotation}
      onSelectAnnotation={onSelectAnnotation} />)
    const canvas = screen.getByLabelText(/Image preview for sample.png/) as HTMLCanvasElement
    return { canvas, onCreateAnnotation, onUpdateAnnotation, onSelectAnnotation, ...view }
  }

  function pointer(canvas: HTMLCanvasElement, type: 'pointerDown' | 'pointerMove' | 'pointerUp', x: number, y: number, pointerId = 1, button = 0) {
    fireEvent[type](canvas, { pointerId, pointerType: 'mouse', button, clientX: x, clientY: y })
  }

  it('converts pointer coordinates into original image pixels after zoom', () => {
    const { canvas, onCreateAnnotation } = renderCanvas()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('120%').textContent).toBe('120%')
    pointer(canvas, 'pointerDown', 22, 32)
    pointer(canvas, 'pointerMove', 70, 68)
    pointer(canvas, 'pointerUp', 70, 68)
    expect(onCreateAnnotation).toHaveBeenCalledWith({ x: 10, y: 10, width: 40, height: 30 })
  })

  it('selects and moves a box, then resizes it from the selected corner', () => {
    const { canvas, onUpdateAnnotation, onSelectAnnotation, rerender } = renderCanvas([box], null)
    pointer(canvas, 'pointerDown', 50, 60)
    expect(onSelectAnnotation).toHaveBeenCalledWith('box-1')
    pointer(canvas, 'pointerMove', 60, 68)
    pointer(canvas, 'pointerUp', 60, 68)
    expect(onUpdateAnnotation).toHaveBeenLastCalledWith('box-1', { x: 30, y: 28, width: 20, height: 20 })
    const moved = { ...box, x: 30, y: 28 }
    rerender(<ImageCanvas image={createImage()} filename="sample.png" annotations={[moved]}
      selectedAnnotationId="box-1" activeLabel="Scratch" onCreateAnnotation={vi.fn()}
      onUpdateAnnotation={onUpdateAnnotation} onSelectAnnotation={onSelectAnnotation} />)
    pointer(canvas, 'pointerDown', 60, 68)
    pointer(canvas, 'pointerMove', 80, 88)
    pointer(canvas, 'pointerUp', 80, 88)
    expect(onUpdateAnnotation).toHaveBeenLastCalledWith('box-1', { x: 30, y: 28, width: 40, height: 40 })
  })

  it('pans with Space+drag and middle-mouse drag', () => {
    const { canvas, onSelectAnnotation, onCreateAnnotation } = renderCanvas([box], 'box-1')
    const frame = document.querySelector('.canvas-frame') as HTMLDivElement
    frame.scrollLeft = 40
    frame.scrollTop = 60
    fireEvent.keyDown(canvas, { code: 'Space', key: ' ' })
    pointer(canvas, 'pointerDown', 50, 60)
    pointer(canvas, 'pointerMove', 35, 40)
    pointer(canvas, 'pointerUp', 35, 40)
    fireEvent.keyUp(window, { code: 'Space', key: ' ' })
    expect([frame.scrollLeft, frame.scrollTop]).toEqual([55, 80])
    pointer(canvas, 'pointerDown', 50, 60, 2, 1)
    pointer(canvas, 'pointerMove', 60, 65, 2, 1)
    pointer(canvas, 'pointerUp', 60, 65, 2, 1)
    expect([frame.scrollLeft, frame.scrollTop]).toEqual([45, 75])
    expect(onSelectAnnotation).not.toHaveBeenCalled()
    expect(onCreateAnnotation).not.toHaveBeenCalled()
  })

  it('uses a two-finger touch gesture to pan without creating a box', () => {
    const { canvas, onCreateAnnotation } = renderCanvas()
    const frame = document.querySelector('.canvas-frame') as HTMLDivElement
    frame.scrollLeft = 40
    frame.scrollTop = 50
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', button: 0, clientX: 100, clientY: 100 })
    fireEvent.pointerDown(canvas, { pointerId: 2, pointerType: 'touch', button: 0, clientX: 200, clientY: 200 })
    fireEvent.pointerMove(canvas, { pointerId: 2, pointerType: 'touch', button: 0, clientX: 220, clientY: 210 })
    expect([frame.scrollLeft, frame.scrollTop]).toEqual([30, 45])
    fireEvent.pointerUp(canvas, { pointerId: 2, pointerType: 'touch', button: 0, clientX: 220, clientY: 210 })
    expect(onCreateAnnotation).not.toHaveBeenCalled()
  })

  it('nudges the selected box with arrow keys, using larger steps with Shift', () => {
    const { canvas, onUpdateAnnotation } = renderCanvas([box], box.id)
    fireEvent.keyDown(canvas, { key: 'ArrowRight' })
    expect(onUpdateAnnotation).toHaveBeenLastCalledWith(box.id, { x: 21, y: 20, width: 20, height: 20 })
    fireEvent.keyDown(canvas, { key: 'ArrowDown', shiftKey: true })
    expect(onUpdateAnnotation).toHaveBeenLastCalledWith(box.id, { x: 20, y: 30, width: 20, height: 20 })
  })
})
