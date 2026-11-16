import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AnnotationPanel } from './AnnotationPanel'

describe('AnnotationPanel', () => {
  it('changes the label and calls undo and redo controls', () => {
    const onLabelChange = vi.fn()
    const onUndo = vi.fn()
    const onRedo = vi.fn()
    const { unmount } = render(
      <AnnotationPanel
        annotations={[]}
        selectedAnnotationId={null}
        activeLabel="Scratch"
        onLabelChange={onLabelChange}
        onSelect={vi.fn()}
        onDeleteSelected={vi.fn()}
        onUndo={onUndo}
        onRedo={onRedo}
        canUndo={false}
        canRedo={false}
      />,
    )

    fireEvent.change(screen.getByLabelText('New box label'), { target: { value: 'Crack' } })
    expect(onLabelChange).toHaveBeenCalledWith('Crack')
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Redo' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Delete selected' })).toHaveProperty('disabled', true)
    unmount()

    render(
      <AnnotationPanel
        annotations={[]}
        selectedAnnotationId="box-1"
        activeLabel="Scratch"
        onLabelChange={onLabelChange}
        onSelect={vi.fn()}
        onDeleteSelected={vi.fn()}
        onUndo={onUndo}
        onRedo={onRedo}
        canUndo
        canRedo
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(onUndo).toHaveBeenCalledOnce()
    expect(onRedo).toHaveBeenCalledOnce()
  })
})
