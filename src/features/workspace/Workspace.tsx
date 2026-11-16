import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Button } from '@mui/material'
import { AnnotationPanel } from '../annotations/AnnotationPanel'
import type { Annotation, AnnotationBounds, AnnotationLabel } from '../annotations/types'
import { ImageCanvas } from '../canvas/ImageCanvas'

type LoadedImage = {
  requestId: number
  element: HTMLImageElement
  filename: string
}

const supportedMimeTypes = new Set(['image/png', 'image/jpeg'])
const supportedExtensions = /\.(png|jpe?g)$/i

function isSupportedImage(file: File) {
  // Browsers normally provide a MIME type. The extension fallback also allows
  // valid files from systems that leave File.type empty; image decoding below
  // still rejects a mislabeled or corrupted file.
  return supportedMimeTypes.has(file.type) || (!file.type && supportedExtensions.test(file.name))
}

export function Workspace() {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const activeObjectUrlRef = useRef<string | null>(null)
  const loadRequestRef = useRef(0)
  const [loadedImage, setLoadedImage] = useState<LoadedImage | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [annotations, setAnnotations] = useState<Annotation[]>([])
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null)
  const [activeLabel, setActiveLabel] = useState<AnnotationLabel>('Scratch')

  useEffect(() => () => {
    loadRequestRef.current += 1
    if (activeObjectUrlRef.current) URL.revokeObjectURL(activeObjectUrlRef.current)
  }, [])

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return

    if (!isSupportedImage(file)) {
      setError('Choose a PNG or JPEG image.')
      return
    }

    const requestId = ++loadRequestRef.current
    if (activeObjectUrlRef.current) URL.revokeObjectURL(activeObjectUrlRef.current)

    const objectUrl = URL.createObjectURL(file)
    activeObjectUrlRef.current = objectUrl
    setError(null)
    setIsLoading(true)

    const image = new Image()
    image.onload = () => {
      if (requestId !== loadRequestRef.current) {
        URL.revokeObjectURL(objectUrl)
        return
      }
      URL.revokeObjectURL(objectUrl)
      activeObjectUrlRef.current = null
      setLoadedImage({ requestId, element: image, filename: file.name })
      setAnnotations([])
      setSelectedAnnotationId(null)
      setIsLoading(false)
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      if (activeObjectUrlRef.current === objectUrl) activeObjectUrlRef.current = null
      if (requestId !== loadRequestRef.current) return
      setIsLoading(false)
      setError('This image could not be opened. Try another PNG or JPEG file.')
    }
    image.src = objectUrl
  }

  function handleClearImage() {
    loadRequestRef.current += 1
    if (activeObjectUrlRef.current) URL.revokeObjectURL(activeObjectUrlRef.current)
    activeObjectUrlRef.current = null
    setLoadedImage(null)
    setAnnotations([])
    setSelectedAnnotationId(null)
    setIsLoading(false)
    setError(null)
  }

  function handleCreateAnnotation(bounds: AnnotationBounds) {
    const annotation: Annotation = {
      id: createAnnotationId(),
      ...bounds,
      label: activeLabel,
    }
    setAnnotations((current) => [...current, annotation])
    setSelectedAnnotationId(annotation.id)
  }

  function handleDeleteSelectedAnnotation() {
    if (!selectedAnnotationId) return
    setAnnotations((current) => current.filter((annotation) => annotation.id !== selectedAnnotationId))
    setSelectedAnnotationId(null)
  }

  return (
    <section className="workspace" id="workspace" aria-labelledby="workspace-title">
      <div className="workspace-heading">
        <div>
          <p className="eyebrow">IMAGE ANNOTATION STUDIO</p>
          <h1 id="workspace-title">Workspace</h1>
          <p className="workspace-subtitle">Create, label, and review bounding boxes on your image.</p>
        </div>
        <span className="state-pill">Canvas navigation</span>
      </div>

      <div className="canvas-panel">
        <div className="canvas-toolbar">
          <div className="file-details" aria-live="polite">
            <span className="file-indicator" aria-hidden="true">IMG</span>
            <span className="filename" title={loadedImage?.filename ?? undefined}>
              {loadedImage?.filename ?? (isLoading ? 'Loading image…' : 'No image selected')}
            </span>
          </div>
          <div className="canvas-actions">
            <input
              ref={fileInputRef}
              className="visually-hidden"
              type="file"
              accept="image/png,image/jpeg,.png,.jpg,.jpeg"
              aria-label="Choose a PNG or JPEG image"
              onChange={handleFileChange}
            />
            <Button
              variant="contained"
              disableElevation
              size="small"
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoading}
            >
              Upload image
            </Button>
            <Button
              variant="outlined"
              size="small"
              onClick={handleClearImage}
              disabled={!loadedImage && !isLoading && !error}
            >
              Clear image
            </Button>
          </div>
        </div>

        {error && <p className="upload-error" role="alert">{error}</p>}

        {loadedImage ? (
          <ImageCanvas
            key={loadedImage.requestId}
            image={loadedImage.element}
            filename={loadedImage.filename}
            annotations={annotations}
            selectedAnnotationId={selectedAnnotationId}
            activeLabel={activeLabel}
            onCreateAnnotation={handleCreateAnnotation}
            onSelectAnnotation={setSelectedAnnotationId}
          />
        ) : (
          <div className="canvas-empty" aria-live="polite">
            <div className="empty-icon" aria-hidden="true"><span /><span /><span /></div>
            <h2>{isLoading ? 'Loading image…' : 'Your canvas is ready'}</h2>
            <p>Choose a PNG or JPEG image. It will be displayed here at its original proportions.</p>
          </div>
        )}
        {loadedImage && <p className="canvas-hint">Choose a label, then click and drag on the image to create a bounding box.</p>}
      </div>

      {loadedImage && (
        <AnnotationPanel
          annotations={annotations}
          selectedAnnotationId={selectedAnnotationId}
          activeLabel={activeLabel}
          onLabelChange={setActiveLabel}
          onSelect={setSelectedAnnotationId}
          onDeleteSelected={handleDeleteSelectedAnnotation}
        />
      )}
    </section>
  )
}

function createAnnotationId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `annotation-${Date.now()}-${Math.random().toString(36).slice(2)}`
}
