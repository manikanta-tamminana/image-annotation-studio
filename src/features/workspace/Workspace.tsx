import { useEffect, useReducer, useRef, useState, type ChangeEvent } from 'react'
import { Button } from '@mui/material'
import { createAnnotationExport, parseAnnotationExport } from '../annotations/annotationJson'
import { AnnotationPanel } from '../annotations/AnnotationPanel'
import type { Annotation, AnnotationBounds, AnnotationLabel } from '../annotations/types'
import { ImageCanvas } from '../canvas/ImageCanvas'
import { clearSession, loadSession, saveSession } from '../persistence/sessionDatabase'

type LoadedImage = {
  requestId: number
  element: HTMLImageElement
  filename: string
  blob: Blob
}

type AnnotationSnapshot = {
  annotations: Annotation[]
  selectedAnnotationId: string | null
}

type AnnotationHistory = {
  present: AnnotationSnapshot
  past: AnnotationSnapshot[]
  future: AnnotationSnapshot[]
}

type AnnotationHistoryAction =
  | { type: 'commit'; snapshot: AnnotationSnapshot }
  | { type: 'replace'; snapshot: AnnotationSnapshot }
  | { type: 'select'; id: string | null }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset' }

const initialAnnotationHistory: AnnotationHistory = {
  present: { annotations: [], selectedAnnotationId: null },
  past: [],
  future: [],
}

function annotationHistoryReducer(state: AnnotationHistory, action: AnnotationHistoryAction): AnnotationHistory {
  switch (action.type) {
    case 'commit':
      return { present: action.snapshot, past: [...state.past, state.present], future: [] }
    case 'replace':
      return { present: action.snapshot, past: [], future: [] }
    case 'select':
      if (state.present.selectedAnnotationId === action.id) return state
      return { ...state, present: { ...state.present, selectedAnnotationId: action.id } }
    case 'undo': {
      if (!state.past.length) return state
      const present = state.past[state.past.length - 1]
      return { present, past: state.past.slice(0, -1), future: [...state.future, state.present] }
    }
    case 'redo': {
      if (!state.future.length) return state
      const present = state.future[state.future.length - 1]
      return { present, past: [...state.past, state.present], future: state.future.slice(0, -1) }
    }
    case 'reset':
      return initialAnnotationHistory
  }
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
  const importInputRef = useRef<HTMLInputElement>(null)
  const activeObjectUrlRef = useRef<string | null>(null)
  const loadRequestRef = useRef(0)
  const saveRequestRef = useRef(0)
  const pendingSaveRef = useRef<Promise<void> | null>(null)
  const [loadedImage, setLoadedImage] = useState<LoadedImage | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isRestoring, setIsRestoring] = useState(true)
  const [isImporting, setIsImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sessionFeedback, setSessionFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(null)
  const [persistenceEnabled, setPersistenceEnabled] = useState(false)
  const [annotationHistory, dispatchAnnotationHistory] = useReducer(annotationHistoryReducer, initialAnnotationHistory)
  const { annotations, selectedAnnotationId } = annotationHistory.present
  const [activeLabel, setActiveLabel] = useState<AnnotationLabel>('Scratch')

  useEffect(() => {
    function handleAnnotationShortcuts(event: KeyboardEvent) {
      if (isEditableTarget(event.target)) return

      const hasModifier = event.metaKey || event.ctrlKey
      if (hasModifier && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        dispatchAnnotationHistory({ type: event.shiftKey ? 'redo' : 'undo' })
        return
      }
      if (hasModifier && event.key.toLowerCase() === 'y') {
        event.preventDefault()
        dispatchAnnotationHistory({ type: 'redo' })
        return
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedAnnotationId) {
        event.preventDefault()
        handleDeleteSelectedAnnotation()
      }
    }

    window.addEventListener('keydown', handleAnnotationShortcuts)
    return () => window.removeEventListener('keydown', handleAnnotationShortcuts)
  }, [annotations, selectedAnnotationId])

  useEffect(() => () => {
    loadRequestRef.current += 1
    if (activeObjectUrlRef.current) URL.revokeObjectURL(activeObjectUrlRef.current)
  }, [])

  useEffect(() => {
    let cancelled = false
    const requestId = ++loadRequestRef.current

    void loadSession().then((savedSession) => {
      if (cancelled || !savedSession) return

      const validated = parseAnnotationExport(JSON.stringify({
        schemaVersion: 1,
        image: { filename: savedSession.filename, width: savedSession.width, height: savedSession.height },
        annotations: savedSession.annotations,
      }))
      const objectUrl = URL.createObjectURL(savedSession.imageBlob)
      activeObjectUrlRef.current = objectUrl
      const image = new Image()
      image.onload = () => {
        URL.revokeObjectURL(objectUrl)
        if (activeObjectUrlRef.current === objectUrl) activeObjectUrlRef.current = null
        if (cancelled || requestId !== loadRequestRef.current) return
        if (image.naturalWidth !== savedSession.width || image.naturalHeight !== savedSession.height) {
          setSessionFeedback({ kind: 'error', message: 'The saved image dimensions do not match its session. Clear the session and upload the image again.' })
          return
        }

        setLoadedImage({ requestId, element: image, filename: savedSession.filename, blob: savedSession.imageBlob })
        dispatchAnnotationHistory({
          type: 'replace',
          snapshot: { annotations: validated.annotations, selectedAnnotationId: null },
        })
        setPersistenceEnabled(true)
        setSessionFeedback({ kind: 'success', message: `Restored ${validated.annotations.length} annotation${validated.annotations.length === 1 ? '' : 's'} from this browser.` })
      }
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl)
        if (activeObjectUrlRef.current === objectUrl) activeObjectUrlRef.current = null
        if (cancelled || requestId !== loadRequestRef.current) return
        setSessionFeedback({ kind: 'error', message: 'The saved image could not be opened. Clear the session and upload the image again.' })
      }
      image.src = objectUrl
    }).catch((cause: unknown) => {
      if (!cancelled) {
        setSessionFeedback({ kind: 'error', message: errorMessage(cause, 'Could not restore the saved session.') })
      }
    }).finally(() => {
      if (!cancelled) setIsRestoring(false)
    })

    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!loadedImage || !persistenceEnabled || isRestoring) return

    const saveId = ++saveRequestRef.current
    const timer = window.setTimeout(() => {
      const pendingSave = saveSession({
        filename: loadedImage.filename,
        width: loadedImage.element.naturalWidth,
        height: loadedImage.element.naturalHeight,
        annotations,
        imageBlob: loadedImage.blob,
      })
      pendingSaveRef.current = pendingSave
      void pendingSave.then(() => {
        if (saveId === saveRequestRef.current) {
          setSessionFeedback({ kind: 'success', message: 'Session saved locally in this browser.' })
        }
      }).catch((cause: unknown) => {
        if (saveId === saveRequestRef.current) {
          setSessionFeedback({ kind: 'error', message: errorMessage(cause, 'Could not save the session locally.') })
        }
      })
    }, 350)

    return () => {
      window.clearTimeout(timer)
      saveRequestRef.current += 1
    }
  }, [loadedImage, annotations, persistenceEnabled, isRestoring])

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
      setLoadedImage({ requestId, element: image, filename: file.name, blob: file })
      dispatchAnnotationHistory({ type: 'reset' })
      setIsLoading(false)
      setPersistenceEnabled(true)
      setSessionFeedback({ kind: 'success', message: 'Image loaded. Saving this session locally…' })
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
    dispatchAnnotationHistory({ type: 'reset' })
    setIsLoading(false)
    setError(null)
    setPersistenceEnabled(false)
    setSessionFeedback({ kind: 'success', message: 'Image cleared. Removing its saved session…' })
    void removeSavedSession().then(() => {
      setSessionFeedback({ kind: 'success', message: 'Image and saved session cleared.' })
    }).catch((cause: unknown) => {
      setSessionFeedback({ kind: 'error', message: errorMessage(cause, 'Image cleared, but the saved session could not be removed.') })
    })
  }

  async function removeSavedSession() {
    saveRequestRef.current += 1
    await pendingSaveRef.current?.catch(() => undefined)
    await clearSession()
  }

  async function handleSaveSession() {
    if (!loadedImage) return
    const saveId = ++saveRequestRef.current
    setPersistenceEnabled(true)
    setSessionFeedback({ kind: 'success', message: 'Saving session locally…' })
    const pendingSave = saveSession({
      filename: loadedImage.filename,
      width: loadedImage.element.naturalWidth,
      height: loadedImage.element.naturalHeight,
      annotations,
      imageBlob: loadedImage.blob,
    })
    pendingSaveRef.current = pendingSave
    try {
      await pendingSave
      if (saveId === saveRequestRef.current) setSessionFeedback({ kind: 'success', message: 'Session saved locally in this browser.' })
    } catch (cause) {
      if (saveId === saveRequestRef.current) setSessionFeedback({ kind: 'error', message: errorMessage(cause, 'Could not save the session locally.') })
    }
  }

  async function handleClearSession() {
    setPersistenceEnabled(false)
    setSessionFeedback({ kind: 'success', message: 'Removing the saved session…' })
    try {
      await removeSavedSession()
      setSessionFeedback({ kind: 'success', message: 'Saved session cleared. The current workspace remains open.' })
    } catch (cause) {
      setSessionFeedback({ kind: 'error', message: errorMessage(cause, 'Could not clear the saved session.') })
    }
  }

  function handleExportJson() {
    if (!loadedImage) return
    const content = createAnnotationExport(
      loadedImage.filename,
      loadedImage.element.naturalWidth,
      loadedImage.element.naturalHeight,
      annotations,
    )
    const blob = new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' })
    const objectUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = objectUrl
    link.download = `${safeFileBaseName(loadedImage.filename)}-annotations.json`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
    setSessionFeedback({ kind: 'success', message: `Exported ${annotations.length} annotation${annotations.length === 1 ? '' : 's'} as JSON.` })
  }

  async function handleImportJson(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    if (!loadedImage) {
      setSessionFeedback({ kind: 'error', message: 'Upload an image before importing its annotations.' })
      return
    }

    setIsImporting(true)
    try {
      const imported = parseAnnotationExport(await file.text())
      if (
        imported.image.width !== loadedImage.element.naturalWidth
        || imported.image.height !== loadedImage.element.naturalHeight
      ) {
        throw new Error(`This JSON belongs to a ${imported.image.width} × ${imported.image.height} image; the current image is ${loadedImage.element.naturalWidth} × ${loadedImage.element.naturalHeight}.`)
      }

      dispatchAnnotationHistory({
        type: 'replace',
        snapshot: { annotations: imported.annotations, selectedAnnotationId: null },
      })
      setPersistenceEnabled(true)
      setSessionFeedback({ kind: 'success', message: `Imported ${imported.annotations.length} annotation${imported.annotations.length === 1 ? '' : 's'}.` })
    } catch (cause) {
      setSessionFeedback({ kind: 'error', message: errorMessage(cause, 'Could not import the annotation file.') })
    } finally {
      setIsImporting(false)
    }
  }

  function handleCreateAnnotation(bounds: AnnotationBounds) {
    const annotation: Annotation = {
      id: createAnnotationId(),
      ...bounds,
      label: activeLabel,
    }
    dispatchAnnotationHistory({
      type: 'commit',
      snapshot: {
        annotations: [...annotations, annotation],
        selectedAnnotationId: annotation.id,
      },
    })
  }

  function handleDeleteSelectedAnnotation() {
    if (!selectedAnnotationId) return
    dispatchAnnotationHistory({
      type: 'commit',
      snapshot: {
        annotations: annotations.filter((annotation) => annotation.id !== selectedAnnotationId),
        selectedAnnotationId: null,
      },
    })
  }

  function handleUpdateAnnotation(id: string, bounds: AnnotationBounds) {
    const current = annotations.find((annotation) => annotation.id === id)
    if (!current || sameBounds(current, bounds)) return

    dispatchAnnotationHistory({
      type: 'commit',
      snapshot: {
        annotations: annotations.map((annotation) => annotation.id === id ? { ...annotation, ...bounds } : annotation),
        selectedAnnotationId: id,
      },
    })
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
              disabled={isLoading || isRestoring}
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
            onUpdateAnnotation={handleUpdateAnnotation}
            onSelectAnnotation={(id) => dispatchAnnotationHistory({ type: 'select', id })}
          />
        ) : (
          <div className="canvas-empty" aria-live="polite">
            <div className="empty-icon" aria-hidden="true"><span /><span /><span /></div>
          <h2>{isRestoring ? 'Restoring saved session…' : isLoading ? 'Loading image…' : 'Your canvas is ready'}</h2>
          <p>{isRestoring ? 'Checking this browser for a saved image and annotations.' : 'Choose a PNG or JPEG image. It will be displayed here at its original proportions.'}</p>
          </div>
        )}
        {loadedImage && <p className="canvas-hint">Choose a label, then click and drag on the image to create a bounding box.</p>}
      </div>

      <div className="session-toolbar" aria-label="Session and annotation file controls">
        <div className="session-toolbar-copy">
          <strong>Session</strong>
          {sessionFeedback && (
            <span className={sessionFeedback.kind === 'error' ? 'session-feedback session-feedback-error' : 'session-feedback'} role={sessionFeedback.kind === 'error' ? 'alert' : 'status'}>
              {sessionFeedback.message}
            </span>
          )}
        </div>
        <div className="session-toolbar-actions">
          <input
            ref={importInputRef}
            className="visually-hidden"
            type="file"
            accept="application/json,.json"
            aria-label="Choose an annotation JSON file"
            onChange={handleImportJson}
          />
          <Button variant="outlined" size="small" onClick={handleSaveSession} disabled={!loadedImage || isRestoring}>
            Save session
          </Button>
          <Button variant="outlined" size="small" onClick={handleExportJson} disabled={!loadedImage}>
            Export JSON
          </Button>
          <Button variant="outlined" size="small" onClick={() => importInputRef.current?.click()} disabled={!loadedImage || isImporting}>
            {isImporting ? 'Importing…' : 'Import JSON'}
          </Button>
          <Button variant="text" size="small" color="error" onClick={() => void handleClearSession()} disabled={isRestoring}>
            Clear session
          </Button>
        </div>
      </div>

      {loadedImage && (
        <AnnotationPanel
          annotations={annotations}
          selectedAnnotationId={selectedAnnotationId}
          activeLabel={activeLabel}
          onLabelChange={setActiveLabel}
          onSelect={(id) => dispatchAnnotationHistory({ type: 'select', id })}
          onDeleteSelected={handleDeleteSelectedAnnotation}
          onUndo={() => dispatchAnnotationHistory({ type: 'undo' })}
          onRedo={() => dispatchAnnotationHistory({ type: 'redo' })}
          canUndo={annotationHistory.past.length > 0}
          canRedo={annotationHistory.future.length > 0}
        />
      )}
    </section>
  )
}

function sameBounds(left: AnnotationBounds, right: AnnotationBounds) {
  return left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'))
}

function createAnnotationId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `annotation-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback
}

function safeFileBaseName(filename: string) {
  return filename.replace(/\.[^.]+$/, '').replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '') || 'image'
}
