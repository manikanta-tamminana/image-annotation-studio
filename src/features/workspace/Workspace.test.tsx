import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnnotationBounds } from '../annotations/types'
import { Workspace } from './Workspace'

const persistence = vi.hoisted(() => ({
  clearSession: vi.fn<() => Promise<void>>(),
  loadSession: vi.fn<() => Promise<unknown>>(),
  saveSession: vi.fn<(...args: unknown[]) => Promise<void>>(),
}))

vi.mock('../persistence/sessionDatabase', () => persistence)
vi.mock('../canvas/ImageCanvas', () => ({
  ImageCanvas: (props: {
    annotations: Array<{ id: string; label: string }>
    onCreateAnnotation: (bounds: AnnotationBounds) => void
    onDeleteAnnotation?: () => void
  }) => <div data-testid="canvas-controls">
    <button onClick={() => props.onCreateAnnotation({ x: 2, y: 3, width: 10, height: 8 })}>Draw test box</button>
    <output>{props.annotations.map((item) => item.label).join(',')}</output>
  </div>,
}))

class TestImage {
  naturalWidth = 100
  naturalHeight = 80
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  set src(_value: string) {
    queueMicrotask(() => {
      if (_value.includes('broken')) this.onerror?.()
      else this.onload?.()
    })
  }
}

describe('Workspace', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    persistence.loadSession.mockResolvedValue(null)
    persistence.saveSession.mockResolvedValue(undefined)
    persistence.clearSession.mockResolvedValue(undefined)
    vi.stubGlobal('Image', TestImage)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn((file: Blob) => `blob:${(file as File).name?.includes('broken') ? 'broken' : 'good'}`), revokeObjectURL: vi.fn() })
  })

  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

  it('rejects unsupported uploads and reports image decode errors', async () => {
    render(<Workspace />)
    await screen.findByText('Your canvas is ready')
    const input = screen.getByLabelText('Choose a PNG or JPEG image') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] } })
    expect((await screen.findByRole('alert')).textContent).toContain('Choose a PNG or JPEG image.')

    fireEvent.change(input, { target: { files: [new File(['x'], 'broken.png', { type: 'image/png' })] } })
    expect((await screen.findByRole('alert')).textContent).toContain('This image could not be opened.')
  })

  it('imports annotations only when dimensions match and supports delete/undo keyboard actions', async () => {
    render(<Workspace />)
    await screen.findByText('Your canvas is ready')
    fireEvent.change(screen.getAllByLabelText('Choose a PNG or JPEG image')[0], {
      target: { files: [new File(['x'], 'sample.png', { type: 'image/png' })] },
    })
    await screen.findByTestId('canvas-controls')

    const importInput = screen.getByLabelText('Choose an annotation JSON file')
    const wrongDimensions = JSON.stringify({ schemaVersion: 1, image: { filename: 'other.png', width: 200, height: 80 }, annotations: [] })
    fireEvent.change(importInput, { target: { files: [new File([wrongDimensions], 'wrong.json', { type: 'application/json' })] } })
    expect((await screen.findByRole('alert')).textContent).toContain('This JSON belongs to a 200 × 80 image')

    const validJson = JSON.stringify({ schemaVersion: 1, image: { filename: 'sample.png', width: 100, height: 80 }, annotations: [{ id: 'box-1', x: 1, y: 1, width: 10, height: 10, label: 'Crack' }] })
    fireEvent.change(importInput, { target: { files: [new File([validJson], 'boxes.json', { type: 'application/json' })] } })
    expect(await screen.findByText('Crack')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Crack/ }))
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(document.querySelector('.annotation-row-label')).toBeNull()
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })
    await waitFor(() => expect(document.querySelector('.annotation-row-label')?.textContent).toBe('Crack'))
  })

  it('autosaves edits, restores a saved session, and clears the saved session', async () => {
    render(<Workspace />)
    await screen.findByText('Your canvas is ready')
    const imageFile = new File(['image'], 'sample.png', { type: 'image/png' })
    fireEvent.change(screen.getByLabelText('Choose a PNG or JPEG image'), { target: { files: [imageFile] } })
    await screen.findByTestId('canvas-controls')
    fireEvent.click(screen.getByRole('button', { name: 'Draw test box' }))
    await waitFor(() => expect(persistence.saveSession).toHaveBeenCalled(), { timeout: 2000 })

    fireEvent.click(screen.getByRole('button', { name: 'Clear session' }))
    await waitFor(() => expect(persistence.clearSession).toHaveBeenCalled())
    expect(await screen.findByText('Saved session cleared. The current workspace remains open.')).toBeTruthy()
    vi.useRealTimers()
  })

  it('shows persistence failures without crashing the workspace', async () => {
    persistence.loadSession.mockRejectedValue(new Error('Storage unavailable'))
    render(<Workspace />)
    expect((await screen.findByRole('alert')).textContent).toContain('Storage unavailable')
    expect(screen.getByText('Your canvas is ready')).toBeTruthy()
  })

  it('restores a valid saved image and annotation after startup', async () => {
    persistence.loadSession.mockResolvedValue({
      filename: 'restored.png', width: 100, height: 80, imageBlob: new Blob(['image'], { type: 'image/png' }),
      annotations: [{ id: 'restored-box', x: 1, y: 1, width: 10, height: 10, label: 'Defect' }],
    })
    render(<Workspace />)
    expect(await screen.findByTestId('canvas-controls')).toBeTruthy()
    expect(document.querySelector('.annotation-row-label')?.textContent).toBe('Defect')
  })

  it('reports a failed clear-session request', async () => {
    persistence.clearSession.mockRejectedValue(new Error('Cannot clear storage'))
    render(<Workspace />)
    await screen.findByText('Your canvas is ready')
    fireEvent.click(screen.getByRole('button', { name: 'Clear session' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Cannot clear storage')
  })
})
