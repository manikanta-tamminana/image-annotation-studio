import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Button } from '@mui/material'
import { ANNOTATION_COLORS, type Annotation, type AnnotationBounds, type AnnotationLabel } from '../annotations/types'
import { boundsOf, getBounds, getOppositeCorner, moveBounds, resizeBounds, type Point, type ResizeHandle } from './geometry'

type ImageCanvasProps = {
  image: HTMLImageElement
  filename: string
  annotations: Annotation[]
  selectedAnnotationId: string | null
  activeLabel: AnnotationLabel
  onCreateAnnotation: (bounds: AnnotationBounds) => void
  onUpdateAnnotation: (id: string, bounds: AnnotationBounds) => void
  onSelectAnnotation: (id: string | null) => void
  labelColors?: Record<string, string>
}

type Size = { width: number; height: number }
type ZoomAnchor = { imageX: number; imageY: number; viewportX: number; viewportY: number }
type ActiveDrag =
  | { kind: 'draw'; pointerId: number; start: Point }
  | { kind: 'pan'; pointerId: number; pointerIds?: number[]; startClient: Point; startScrollLeft: number; startScrollTop: number }
  | { kind: 'move'; pointerId: number; id: string; start: Point; origin: AnnotationBounds }
  | { kind: 'resize'; pointerId: number; id: string; handle: ResizeHandle; fixed: Point; origin: AnnotationBounds }

const MIN_ZOOM = 0.2
const MAX_ZOOM = 8
const ZOOM_STEP = 1.2
const MIN_DRAG_SIZE_CSS_PIXELS = 4
const HANDLE_RADIUS_CSS_PIXELS = 7
const HANDLE_HIT_RADIUS_CSS_PIXELS = 12

/** Draws image-coordinate annotations and reports edits to the workspace. */
export function ImageCanvas({
  image,
  filename,
  annotations,
  selectedAnnotationId,
  activeLabel,
  onCreateAnnotation,
  onUpdateAnnotation,
  onSelectAnnotation,
  labelColors = {},
}: ImageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<ActiveDrag | null>(null)
  const touchPointersRef = useRef(new Map<number, Point>())
  const spacePressedRef = useRef(false)
  const pendingZoomAnchorRef = useRef<ZoomAnchor | null>(null)
  const [preview, setPreview] = useState<AnnotationBounds | null>(null)
  const [editPreview, setEditPreview] = useState<Annotation | null>(null)
  const [isPanning, setIsPanning] = useState(false)
  const [viewportSize, setViewportSize] = useState<Size>({ width: 0, height: 0 })
  const [zoom, setZoom] = useState(1)
  const zoomRef = useRef(zoom)
  const onSelectAnnotationRef = useRef(onSelectAnnotation)
  const interactionRef = useRef({ annotations, selectedAnnotationId, onUpdateAnnotation, imageWidth: image.naturalWidth, imageHeight: image.naturalHeight })

  useEffect(() => {
    onSelectAnnotationRef.current = onSelectAnnotation
    interactionRef.current = { annotations, selectedAnnotationId, onUpdateAnnotation, imageWidth: image.naturalWidth, imageHeight: image.naturalHeight }
  }, [annotations, image.naturalHeight, image.naturalWidth, onSelectAnnotation, onUpdateAnnotation, selectedAnnotationId])

  const fitSize = fitImageSize(image.naturalWidth, image.naturalHeight, viewportSize)
  const canvasSize = { width: fitSize.width * zoom, height: fitSize.height * zoom }
  const stageSize = {
    width: Math.max(viewportSize.width, canvasSize.width),
    height: Math.max(viewportSize.height, canvasSize.height),
  }

  const measureViewport = useCallback(() => {
    const frame = frameRef.current
    if (!frame) return
    setViewportSize({ width: frame.clientWidth, height: frame.clientHeight })
  }, [])

  useLayoutEffect(() => {
    measureViewport()
    const frame = frameRef.current
    if (!frame) return

    const observer = new ResizeObserver(measureViewport)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [measureViewport])

  useLayoutEffect(() => {
    const frame = frameRef.current
    const canvas = canvasRef.current
    const anchor = pendingZoomAnchorRef.current
    pendingZoomAnchorRef.current = null
    if (!frame || !canvas) return

    if (!anchor) {
      if (zoom === 1) {
        frame.scrollLeft = 0
        frame.scrollTop = 0
      }
      return
    }

    // Keep the same original image pixel beneath the pointer after the canvas resizes.
    const frameRect = frame.getBoundingClientRect()
    const canvasRect = canvas.getBoundingClientRect()
    const contentX = canvasRect.left - frameRect.left + frame.scrollLeft
      + anchor.imageX * canvasSize.width / image.naturalWidth
    const contentY = canvasRect.top - frameRect.top + frame.scrollTop
      + anchor.imageY * canvasSize.height / image.naturalHeight
    frame.scrollLeft = contentX - anchor.viewportX
    frame.scrollTop = contentY - anchor.viewportY
  }, [canvasSize.height, canvasSize.width, image.naturalHeight, image.naturalWidth, zoom, stageSize.height, stageSize.width])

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
    const visibleAnnotations = editPreview
      ? annotations.map((annotation) => annotation.id === editPreview.id ? editPreview : annotation)
      : annotations
    const drawOrder = [
      ...visibleAnnotations.filter((annotation) => annotation.id !== selectedAnnotationId),
      ...visibleAnnotations.filter((annotation) => annotation.id === selectedAnnotationId),
    ]
    for (const annotation of drawOrder) {
      drawAnnotation(context, canvas, annotation, annotation.id === selectedAnnotationId, labelColors)
    }

    if (preview) {
      context.save()
      context.strokeStyle = labelColors[activeLabel] ?? ANNOTATION_COLORS[activeLabel] ?? '#277ca8'
      context.lineWidth = Math.max(2, canvas.width / 800)
      context.setLineDash([8, 5])
      context.strokeRect(preview.x, preview.y, preview.width, preview.height)
      context.restore()
    }
  }, [image, annotations, selectedAnnotationId, preview, editPreview, activeLabel, canvasSize.width, labelColors])

  const zoomAtPoint = useCallback((factor: number, clientX: number, clientY: number) => {
    const frame = frameRef.current
    const canvas = canvasRef.current
    if (!frame || !canvas || canvas.width === 0 || canvas.height === 0) return false

    const nextZoom = clamp(zoomRef.current * factor, MIN_ZOOM, MAX_ZOOM)
    if (nextZoom === zoomRef.current) return false

    const frameRect = frame.getBoundingClientRect()
    const canvasRect = canvas.getBoundingClientRect()
    pendingZoomAnchorRef.current = {
      imageX: (clientX - canvasRect.left) * canvas.width / canvasRect.width,
      imageY: (clientY - canvasRect.top) * canvas.height / canvasRect.height,
      viewportX: clientX - frameRect.left,
      viewportY: clientY - frameRect.top,
    }
    zoomRef.current = nextZoom
    setZoom(nextZoom)
    return true
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    function handleWheel(event: WheelEvent) {
      // This listener is on the image itself, so margins, scrollbars, and the annotation panel
      // keep their ordinary scrolling behavior. At a zoom limit, allow scrolling to continue.
      const factor = Math.exp(-event.deltaY * 0.001)
      if (zoomAtPoint(factor, event.clientX, event.clientY)) event.preventDefault()
    }

    canvas.addEventListener('wheel', handleWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', handleWheel)
  }, [zoomAtPoint])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.code === 'Escape' && !isEditableTarget(event.target)) {
        event.preventDefault()
        cancelActiveInteraction()
        onSelectAnnotationRef.current(null)
        return
      }
      if (event.code === 'Space' && event.target === canvasRef.current) {
        spacePressedRef.current = true
        event.preventDefault()
        return
      }
      if (event.target === canvasRef.current && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
        const { annotations: currentAnnotations, selectedAnnotationId: currentSelection, onUpdateAnnotation: update, imageWidth, imageHeight } = interactionRef.current
        const selected = currentAnnotations.find((annotation) => annotation.id === currentSelection)
        if (!selected) return
        event.preventDefault()
        const step = event.shiftKey ? 10 : 1
        const delta = {
          x: event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
          y: event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
        }
        update(selected.id, moveBounds(
          boundsOf(selected),
          { x: selected.x, y: selected.y },
          { x: selected.x + delta.x, y: selected.y + delta.y },
          imageWidth,
          imageHeight,
        ))
      }
    }

    function handleKeyUp(event: KeyboardEvent) {
      if (event.code === 'Space') spacePressedRef.current = false
    }

    function handleWindowBlur() {
      spacePressedRef.current = false
      cancelActiveInteraction()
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

  function cancelActiveInteraction() {
    const activeDrag = dragRef.current
    dragRef.current = null
    touchPointersRef.current.clear()
    const canvas = canvasRef.current
    if (activeDrag && canvas?.hasPointerCapture(activeDrag.pointerId)) {
      canvas.releasePointerCapture(activeDrag.pointerId)
    }
    setPreview(null)
    setEditPreview(null)
    setIsPanning(false)
  }

  function getCanvasPoint(event: ReactPointerEvent<HTMLCanvasElement>): Point {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }

    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return { x: 0, y: 0 }
    return {
      x: clamp((event.clientX - rect.left) * canvas.width / rect.width, 0, canvas.width),
      y: clamp((event.clientY - rect.top) * canvas.height / rect.height, 0, canvas.height),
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

  function selectedAnnotation() {
    return annotations.find((annotation) => annotation.id === selectedAnnotationId)
  }

  function resizeHandleAt(point: Point, annotation: Annotation): ResizeHandle | null {
    const canvas = canvasRef.current
    const rect = canvas?.getBoundingClientRect()
    if (!canvas || !rect?.width || !rect.height) return null
    const radiusX = HANDLE_HIT_RADIUS_CSS_PIXELS * canvas.width / rect.width
    const radiusY = HANDLE_HIT_RADIUS_CSS_PIXELS * canvas.height / rect.height
    const corners: Array<[ResizeHandle, Point]> = [
      ['nw', { x: annotation.x, y: annotation.y }],
      ['ne', { x: annotation.x + annotation.width, y: annotation.y }],
      ['sw', { x: annotation.x, y: annotation.y + annotation.height }],
      ['se', { x: annotation.x + annotation.width, y: annotation.y + annotation.height }],
    ]
    return corners.find(([, corner]) => (
      Math.abs(point.x - corner.x) <= radiusX && Math.abs(point.y - corner.y) <= radiusY
    ))?.[0] ?? null
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.pointerType === 'touch') {
      const touches = touchPointersRef.current
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (touches.size >= 2) {
        const frame = frameRef.current
        if (!frame) return
        const points = [...touches.values()]
        const center = points.reduce((sum, point) => ({
          x: sum.x + point.x / points.length,
          y: sum.y + point.y / points.length,
        }), { x: 0, y: 0 })
        event.preventDefault()
        setPreview(null)
        setEditPreview(null)
        dragRef.current = {
          kind: 'pan',
          pointerId: event.pointerId,
          pointerIds: [...touches.keys()],
          startClient: center,
          startScrollLeft: frame.scrollLeft,
          startScrollTop: frame.scrollTop,
        }
        setIsPanning(true)
        event.currentTarget.setPointerCapture(event.pointerId)
        return
      }
    }

    const shouldPan = event.button === 1 || (event.button === 0 && spacePressedRef.current)
    if (shouldPan) {
      const frame = frameRef.current
      if (!frame) return
      event.preventDefault()
      dragRef.current = {
        kind: 'pan',
        pointerId: event.pointerId,
        startClient: { x: event.clientX, y: event.clientY },
        startScrollLeft: frame.scrollLeft,
        startScrollTop: frame.scrollTop,
      }
      setIsPanning(true)
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }

    if (event.button !== 0) return
    const point = getCanvasPoint(event)
    const selected = selectedAnnotation()
    const handle = selected ? resizeHandleAt(point, selected) : null
    if (selected && handle) {
      const fixed = getOppositeCorner(selected, handle)
      dragRef.current = {
        kind: 'resize',
        pointerId: event.pointerId,
        id: selected.id,
        handle,
        fixed,
        origin: boundsOf(selected),
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }

    const hit = annotationAt(point)
    if (hit) {
      setPreview(null)
      onSelectAnnotation(hit.id)
      dragRef.current = {
        kind: 'move',
        pointerId: event.pointerId,
        id: hit.id,
        start: point,
        origin: boundsOf(hit),
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }

    onSelectAnnotation(null)
    dragRef.current = { kind: 'draw', pointerId: event.pointerId, start: point }
    setPreview({ x: point.x, y: point.y, width: 0, height: 0 })
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current
    if (!drag || (drag.pointerId !== event.pointerId && !(drag.kind === 'pan' && drag.pointerIds?.includes(event.pointerId)))) return

    if (drag.kind === 'pan') {
      const frame = frameRef.current
      if (!frame) return
      let pointer = { x: event.clientX, y: event.clientY }
      if (drag.pointerIds) {
        touchPointersRef.current.set(event.pointerId, pointer)
        const points = drag.pointerIds.map((id) => touchPointersRef.current.get(id)).filter((point): point is Point => point !== undefined)
        if (points.length) {
          pointer = points.reduce((sum, point) => ({
            x: sum.x + point.x / points.length,
            y: sum.y + point.y / points.length,
          }), { x: 0, y: 0 })
        }
      }
      frame.scrollLeft = drag.startScrollLeft - (pointer.x - drag.startClient.x)
      frame.scrollTop = drag.startScrollTop - (pointer.y - drag.startClient.y)
      return
    }

    if (drag.kind === 'move' || drag.kind === 'resize') {
      const pointer = getCanvasPoint(event)
      const bounds = drag.kind === 'move'
        ? moveBounds(drag.origin, drag.start, pointer, canvasRef.current?.width ?? 0, canvasRef.current?.height ?? 0)
        : resizeBounds(drag.handle, drag.fixed, pointer, canvasRef.current?.width ?? 0, canvasRef.current?.height ?? 0)
      setEditPreview({ id: drag.id, ...bounds, label: annotations.find((annotation) => annotation.id === drag.id)?.label ?? activeLabel })
      return
    }

    setPreview(getBounds(drag.start, getCanvasPoint(event)))
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.pointerType === 'touch') touchPointersRef.current.delete(event.pointerId)
    const drag = dragRef.current
    if (!drag || (drag.pointerId !== event.pointerId && !(drag.kind === 'pan' && drag.pointerIds?.includes(event.pointerId)))) return

    dragRef.current = null
    setIsPanning(false)
    if (drag.kind === 'draw') {
      const bounds = getBounds(drag.start, getCanvasPoint(event))
      const canvas = canvasRef.current
      const rect = canvas?.getBoundingClientRect()
      const minimumWidth = canvas && rect?.width ? MIN_DRAG_SIZE_CSS_PIXELS * canvas.width / rect.width : Infinity
      const minimumHeight = canvas && rect?.height ? MIN_DRAG_SIZE_CSS_PIXELS * canvas.height / rect.height : Infinity

      setPreview(null)
      if (bounds.width >= minimumWidth && bounds.height >= minimumHeight) {
        onCreateAnnotation(bounds)
      }
    } else if (drag.kind === 'move' || drag.kind === 'resize') {
      const pointer = getCanvasPoint(event)
      const bounds = drag.kind === 'move'
        ? moveBounds(drag.origin, drag.start, pointer, canvasRef.current?.width ?? 0, canvasRef.current?.height ?? 0)
        : resizeBounds(drag.handle, drag.fixed, pointer, canvasRef.current?.width ?? 0, canvasRef.current?.height ?? 0)
      setEditPreview(null)
      onUpdateAnnotation(drag.id, bounds)
    }
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (event.pointerType === 'touch') touchPointersRef.current.delete(event.pointerId)
    const drag = dragRef.current
    if (!drag || (drag.pointerId !== event.pointerId && !(drag.kind === 'pan' && drag.pointerIds?.includes(event.pointerId)))) return
    dragRef.current = null
    setPreview(null)
    setEditPreview(null)
    setIsPanning(false)
  }

  function handleResetView() {
    pendingZoomAnchorRef.current = null
    zoomRef.current = 1
    setZoom(1)
    const frame = frameRef.current
    if (frame) {
      frame.scrollLeft = 0
      frame.scrollTop = 0
    }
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
            disabled={zoom <= MIN_ZOOM}
          >−</Button>
          <span className="zoom-level" aria-live="polite">{Math.round(zoom * 100)}%</span>
          <Button
            variant="outlined"
            size="small"
            aria-label="Zoom in"
            onClick={() => zoomFromControls(ZOOM_STEP)}
            disabled={zoom >= MAX_ZOOM}
          >+</Button>
          <Button variant="text" size="small" onClick={handleResetView}>Reset view</Button>
        </div>
        <span className="view-hint">Wheel to zoom · Space or middle-drag to pan · two-finger drag on touch · arrow keys nudge a selected box</span>
      </div>
      <div ref={frameRef} className="canvas-frame">
        <div
          className="canvas-stage"
          style={{ width: stageSize.width, height: stageSize.height }}
        >
          <canvas
            ref={canvasRef}
            className={`image-canvas${isPanning ? ' image-canvas-panning' : ''}`}
            style={{ width: canvasSize.width, height: canvasSize.height }}
            aria-label={`Image preview for ${filename}. Click and drag to create a box, use two-finger drag on touch to pan, and use arrow keys to nudge the selected box.`}
            tabIndex={0}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onLostPointerCapture={handlePointerCancel}
            onContextMenu={(event) => event.preventDefault()}
          />
        </div>
      </div>
    </>
  )
}

function fitImageSize(imageWidth: number, imageHeight: number, viewport: Size): Size {
  if (imageWidth <= 0 || imageHeight <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return { width: 0, height: 0 }
  }

  const fitScale = Math.min(1, viewport.width / imageWidth, viewport.height / imageHeight)
  return { width: imageWidth * fitScale, height: imageHeight * fitScale }
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'))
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
  labelColors: Record<string, string>,
) {
  const labelColor = labelColors[annotation.label] ?? ANNOTATION_COLORS[annotation.label] ?? '#277ca8'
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

  if (selected) {
    const rect = canvas.getBoundingClientRect()
    const handleRadius = rect.width ? HANDLE_RADIUS_CSS_PIXELS * canvas.width / rect.width : 10
    const corners: Point[] = [
      { x: annotation.x, y: annotation.y },
      { x: annotation.x + annotation.width, y: annotation.y },
      { x: annotation.x, y: annotation.y + annotation.height },
      { x: annotation.x + annotation.width, y: annotation.y + annotation.height },
    ]
    context.fillStyle = '#ffffff'
    context.strokeStyle = '#5148d9'
    context.lineWidth = Math.max(1, handleRadius * 0.3)
    for (const corner of corners) {
      context.beginPath()
      context.arc(corner.x, corner.y, handleRadius, 0, Math.PI * 2)
      context.fill()
      context.stroke()
    }
  }
  context.restore()
}
