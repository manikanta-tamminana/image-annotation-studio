import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Button } from '@mui/material'
import { ANNOTATION_COLORS, type Annotation, type AnnotationBounds, type AnnotationLabel } from '../annotations/types'

type ImageCanvasProps = {
  image: HTMLImageElement
  filename: string
  annotations: Annotation[]
  selectedAnnotationId: string | null
  activeLabel: AnnotationLabel
  onCreateAnnotation: (bounds: AnnotationBounds) => void
  onSelectAnnotation: (id: string | null) => void
}

type Point = { x: number; y: number }
type ViewTransform = { zoom: number; offsetX: number; offsetY: number }
type Size = { width: number; height: number }
type ActiveDrag =
  | { kind: 'draw'; pointerId: number; start: Point }
  | { kind: 'pan'; pointerId: number; startClient: Point; startOffsetX: number; startOffsetY: number }

const MIN_ZOOM = 0.2
const MAX_ZOOM = 8
const ZOOM_STEP = 1.2
const MIN_DRAG_SIZE_CSS_PIXELS = 4

/** Draws image-coordinate annotations and reports edits to the workspace. */
export function ImageCanvas({
  image,
  filename,
  annotations,
  selectedAnnotationId,
  activeLabel,
  onCreateAnnotation,
  onSelectAnnotation,
}: ImageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<ActiveDrag | null>(null)
  const spacePressedRef = useRef(false)
  const [preview, setPreview] = useState<AnnotationBounds | null>(null)
  const [isPanning, setIsPanning] = useState(false)
  const [view, setView] = useState<ViewTransform>({ zoom: 1, offsetX: 0, offsetY: 0 })
  const viewRef = useRef(view)

  const commitView = useCallback((nextView: ViewTransform) => {
    viewRef.current = nextView
    setView(nextView)
  }, [])

  const zoomAtPoint = useCallback((factor: number, clientX: number, clientY: number) => {
    const canvas = canvasRef.current
    if (!canvas) return

    const currentView = viewRef.current
    const nextZoom = clamp(currentView.zoom * factor, MIN_ZOOM, MAX_ZOOM)
    if (nextZoom === currentView.zoom) return

    const rect = canvas.getBoundingClientRect()
    const canvasSize = {
      width: rect.width / currentView.zoom,
      height: rect.height / currentView.zoom,
    }
    const layoutOrigin = {
      x: rect.left - currentView.offsetX,
      y: rect.top - currentView.offsetY,
    }
    const pointerInCanvas = {
      x: clientX - layoutOrigin.x,
      y: clientY - layoutOrigin.y,
    }
    const imagePoint = screenToImage(
      pointerInCanvas,
      { width: canvas.width, height: canvas.height },
      canvasSize,
      currentView,
    )
    const pointAtNewZoom = imageToScreen(
      imagePoint,
      { width: canvas.width, height: canvas.height },
      canvasSize,
      { zoom: nextZoom, offsetX: 0, offsetY: 0 },
    )

    // Keep the same image point beneath the pointer while the scale changes.
    commitView({
      zoom: nextZoom,
      offsetX: pointerInCanvas.x - pointAtNewZoom.x,
      offsetY: pointerInCanvas.y - pointAtNewZoom.y,
    })
  }, [commitView])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) return

    context.clearRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)

    // Draw unselected boxes first so the selected box stays visually on top.
    const drawOrder = [
      ...annotations.filter((annotation) => annotation.id !== selectedAnnotationId),
      ...annotations.filter((annotation) => annotation.id === selectedAnnotationId),
    ]
    for (const annotation of drawOrder) {
      drawAnnotation(context, canvas, annotation, annotation.id === selectedAnnotationId)
    }

    if (preview) {
      context.save()
      context.strokeStyle = ANNOTATION_COLORS[activeLabel]
      context.lineWidth = Math.max(2, canvas.width / 800)
      context.setLineDash([8, 5])
      context.strokeRect(preview.x, preview.y, preview.width, preview.height)
      context.restore()
    }
  }, [image, annotations, selectedAnnotationId, preview, activeLabel])

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return

    function handleWheel(event: WheelEvent) {
      event.preventDefault()
      zoomAtPoint(Math.exp(-event.deltaY * 0.001), event.clientX, event.clientY)
    }

    frame.addEventListener('wheel', handleWheel, { passive: false })
    return () => frame.removeEventListener('wheel', handleWheel)
  }, [zoomAtPoint])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.code === 'Space' && event.target === canvasRef.current) {
        spacePressedRef.current = true
        event.preventDefault()
      }
    }

    function handleKeyUp(event: KeyboardEvent) {
      if (event.code === 'Space') spacePressedRef.current = false
    }

    function handleWindowBlur() {
      spacePressedRef.current = false
      dragRef.current = null
      setPreview(null)
      setIsPanning(false)
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', handleWindowBlur)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', handleWindowBlur)
    }
  }, [])

  function getCanvasPoint(event: ReactPointerEvent<HTMLCanvasElement>): Point {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }

    const currentView = viewRef.current
    const rect = canvas.getBoundingClientRect()
    const canvasSize = { width: rect.width / currentView.zoom, height: rect.height / currentView.zoom }
    const layoutOrigin = { x: rect.left - currentView.offsetX, y: rect.top - currentView.offsetY }
    const pointerInCanvas = { x: event.clientX - layoutOrigin.x, y: event.clientY - layoutOrigin.y }
    const imagePoint = screenToImage(
      pointerInCanvas,
      { width: canvas.width, height: canvas.height },
      canvasSize,
      currentView,
    )

    return {
      x: clamp(imagePoint.x, 0, canvas.width),
      y: clamp(imagePoint.y, 0, canvas.height),
    }
  }

  function annotationAt(point: Point) {
    const drawOrder = [
      ...annotations.filter((annotation) => annotation.id !== selectedAnnotationId),
      ...annotations.filter((annotation) => annotation.id === selectedAnnotationId),
    ]

    return [...drawOrder].reverse().find((annotation) => (
      point.x >= annotation.x
      && point.x <= annotation.x + annotation.width
      && point.y >= annotation.y
      && point.y <= annotation.y + annotation.height
    ))
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    const shouldPan = event.button === 1 || (event.button === 0 && spacePressedRef.current)
    if (shouldPan) {
      event.preventDefault()
      dragRef.current = {
        kind: 'pan',
        pointerId: event.pointerId,
        startClient: { x: event.clientX, y: event.clientY },
        startOffsetX: viewRef.current.offsetX,
        startOffsetY: viewRef.current.offsetY,
      }
      setIsPanning(true)
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }

    if (event.button !== 0) return
    const point = getCanvasPoint(event)
    const hit = annotationAt(point)
    if (hit) {
      dragRef.current = null
      setPreview(null)
      onSelectAnnotation(hit.id)
      return
    }

    onSelectAnnotation(null)
    dragRef.current = { kind: 'draw', pointerId: event.pointerId, start: point }
    setPreview({ x: point.x, y: point.y, width: 0, height: 0 })
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return

    if (drag.kind === 'pan') {
      commitView({
        ...viewRef.current,
        offsetX: drag.startOffsetX + event.clientX - drag.startClient.x,
        offsetY: drag.startOffsetY + event.clientY - drag.startClient.y,
      })
      return
    }

    setPreview(getBounds(drag.start, getCanvasPoint(event)))
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return

    dragRef.current = null
    setIsPanning(false)
    if (drag.kind === 'draw') {
      const bounds = getBounds(drag.start, getCanvasPoint(event))
      const canvas = canvasRef.current
      const rect = canvas?.getBoundingClientRect()
      const minimumWidth = canvas && rect ? MIN_DRAG_SIZE_CSS_PIXELS * canvas.width / rect.width : Infinity
      const minimumHeight = canvas && rect ? MIN_DRAG_SIZE_CSS_PIXELS * canvas.height / rect.height : Infinity

      setPreview(null)
      if (bounds.width >= minimumWidth && bounds.height >= minimumHeight) {
        onCreateAnnotation(bounds)
      }
    }
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return
    dragRef.current = null
    setPreview(null)
    setIsPanning(false)
  }

  function handleResetView() {
    commitView({ zoom: 1, offsetX: 0, offsetY: 0 })
  }

  function zoomFromControls(factor: number) {
    const frame = frameRef.current
    if (!frame) return
    const rect = frame.getBoundingClientRect()
    zoomAtPoint(factor, rect.left + rect.width / 2, rect.top + rect.height / 2)
  }

  return (
    <>
      <div className="view-toolbar">
        <div className="view-controls" aria-label="Canvas view controls">
          <Button
            variant="outlined"
            size="small"
            aria-label="Zoom out"
            onClick={() => zoomFromControls(1 / ZOOM_STEP)}
            disabled={view.zoom <= MIN_ZOOM}
          >−</Button>
          <span className="zoom-level" aria-live="polite">{Math.round(view.zoom * 100)}%</span>
          <Button
            variant="outlined"
            size="small"
            aria-label="Zoom in"
            onClick={() => zoomFromControls(ZOOM_STEP)}
            disabled={view.zoom >= MAX_ZOOM}
          >+</Button>
          <Button variant="text" size="small" onClick={handleResetView}>Reset view</Button>
        </div>
        <span className="view-hint">Wheel to zoom · Focus image, then Space + drag or middle-drag to pan</span>
      </div>
      <div ref={frameRef} className="canvas-frame">
        <canvas
          ref={canvasRef}
          className={`image-canvas${isPanning ? ' image-canvas-panning' : ''}`}
          style={{ transform: `translate(${view.offsetX}px, ${view.offsetY}px) scale(${view.zoom})` }}
          aria-label={`Image preview for ${filename}. Click an annotation to select it, drag to create a box, or pan with Space or middle mouse.`}
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handlePointerCancel}
          onContextMenu={(event) => event.preventDefault()}
        />
      </div>
    </>
  )
}

/** Forward transform: image pixels -> canvas-local displayed CSS pixels. */
function imageToScreen(point: Point, imageSize: Size, canvasSize: Size, view: ViewTransform): Point {
  return {
    x: view.offsetX + point.x * canvasSize.width / imageSize.width * view.zoom,
    y: view.offsetY + point.y * canvasSize.height / imageSize.height * view.zoom,
  }
}

/** Inverse transform: canvas-local displayed CSS pixels -> original image pixels. */
function screenToImage(point: Point, imageSize: Size, canvasSize: Size, view: ViewTransform): Point {
  return {
    x: (point.x - view.offsetX) * imageSize.width / (canvasSize.width * view.zoom),
    y: (point.y - view.offsetY) * imageSize.height / (canvasSize.height * view.zoom),
  }
}

function getBounds(start: Point, end: Point): AnnotationBounds {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }
}

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

function drawAnnotation(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  annotation: Annotation,
  selected: boolean,
) {
  const labelColor = ANNOTATION_COLORS[annotation.label]
  const fontSize = Math.max(12, canvas.width / 100)
  const padding = Math.ceil(fontSize * 0.4)
  const labelHeight = fontSize + padding * 2

  context.save()
  context.strokeStyle = selected ? '#5148d9' : labelColor
  context.lineWidth = Math.max(selected ? 3 : 2, canvas.width / 800)
  context.setLineDash([])
  if (selected) {
    context.fillStyle = 'rgba(81, 72, 217, 0.12)'
    context.fillRect(annotation.x, annotation.y, annotation.width, annotation.height)
  }
  context.strokeRect(annotation.x, annotation.y, annotation.width, annotation.height)

  context.font = `600 ${fontSize}px Inter, system-ui, sans-serif`
  const labelWidth = context.measureText(annotation.label).width + padding * 2
  const labelX = Math.min(annotation.x, Math.max(0, canvas.width - labelWidth))
  const labelY = annotation.y >= labelHeight ? annotation.y - labelHeight : annotation.y
  context.fillStyle = selected ? '#5148d9' : labelColor
  context.fillRect(labelX, labelY, labelWidth, labelHeight)
  context.fillStyle = '#ffffff'
  context.textBaseline = 'middle'
  context.fillText(annotation.label, labelX + padding, labelY + labelHeight / 2)
  context.restore()
}
