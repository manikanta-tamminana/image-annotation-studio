import { useEffect, useReducer, useRef, useState, type ChangeEvent } from 'react'
import { Button } from '@mui/material'
import { createAnnotationExport, imageDimensionsMatch, parseAnnotationExport } from '../annotations/annotationJson'
import { AnnotationPanel } from '../annotations/AnnotationPanel'
import type { Annotation, AnnotationBounds, AnnotationLabel } from '../annotations/types'
import { ImageCanvas } from '../canvas/ImageCanvas'
import { clearSession, loadSession, saveSession } from '../persistence/sessionDatabase'
import { annotationHistoryReducer, initialAnnotationHistory } from './annotationHistory'
import type { RemoteWorkspaceImage } from '../../App'
import { AnnotationConflictError, getAnnotationSnapshot, getImageContent, replaceAnnotationSnapshot, ResourceApiError } from '../auth/resourceClient'

const noOp = () => undefined

type LoadedImage = {
  requestId: number
  element: HTMLImageElement
  filename: string
  blob: Blob
  remoteImageId?: string
}

const supportedMimeTypes = new Set(['image/png', 'image/jpeg'])
const supportedExtensions = /\.(png|jpe?g)$/i

function isSupportedImage(file: File) {
  // Browsers normally provide a MIME type. The extension fallback also allows
  // valid files from systems that leave File.type empty; image decoding below
  // still rejects a mislabeled or corrupted file.
  return supportedMimeTypes.has(file.type) || (!file.type && supportedExtensions.test(file.name))
}

export function Workspace({ remoteImage = null, onSessionExpired = noOp }: { remoteImage?: RemoteWorkspaceImage | null; onSessionExpired?: () => void }) {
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
  const [remoteRevision, setRemoteRevision] = useState<number | null>(null)
  const [remoteReadyId, setRemoteReadyId] = useState('')
  const [remoteConflict, setRemoteConflict] = useState(false)
  const remoteRevisionRef = useRef<number | null>(null)
  const remoteSavedSignatureRef = useRef<string | null>(null)
  const remoteSaveInFlightRef = useRef(false)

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
    if (remoteImage) { setIsRestoring(false); return }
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
  }, [remoteImage])

  useEffect(() => {
    if (!remoteImage) {
      setRemoteRevision(null)
      remoteRevisionRef.current = null
      setRemoteReadyId('')
      remoteSavedSignatureRef.current = null
      return
    }
    let cancelled = false
    const requestId = ++loadRequestRef.current
    setIsRestoring(true)
    setIsLoading(true)
    setSessionFeedback({ kind: 'success', message: `Loading ${remoteImage.image.originalFilename} from the shared dataset…` })
    void Promise.all([getImageContent(remoteImage.image.id, remoteImage.image.mediaType), getAnnotationSnapshot(remoteImage.image.id)]).then(([blob, snapshot]) => {
      if (cancelled || requestId !== loadRequestRef.current) return
      const classById = new Map(remoteImage.classes.map((annotationClass) => [annotationClass.id, annotationClass]))
      const mapped = snapshot.annotations.map((annotation) => {
        const annotationClass = classById.get(annotation.classId)
        if (!annotationClass) throw new Error('An annotation uses a class that is not active in this project. Preserve/export the local copy and review project classes.')
        return { ...annotation, label: annotationClass.name }
      })
      const objectUrl = URL.createObjectURL(blob)
      activeObjectUrlRef.current = objectUrl
      const image = new Image()
      image.onload = () => {
        URL.revokeObjectURL(objectUrl)
        if (activeObjectUrlRef.current === objectUrl) activeObjectUrlRef.current = null
        if (cancelled || requestId !== loadRequestRef.current) return
        if (image.naturalWidth !== remoteImage.image.width || image.naturalHeight !== remoteImage.image.height) {
          setError('The downloaded image dimensions do not match the trusted dataset record.')
          setIsLoading(false); setIsRestoring(false); return
        }
        const record = { requestId, element: image, filename: remoteImage.image.originalFilename, blob, remoteImageId: remoteImage.image.id }
        setLoadedImage(record)
        dispatchAnnotationHistory({ type: 'replace', snapshot: { annotations: mapped, selectedAnnotationId: null } })
        const signature = JSON.stringify(mapped)
        setRemoteRevision(snapshot.revision)
        remoteRevisionRef.current = snapshot.revision
        remoteSavedSignatureRef.current = signature
        setRemoteReadyId(remoteImage.image.id)
        setActiveLabel(mapped[0]?.label ?? remoteImage.classes[0]?.name ?? 'Scratch')
        setRemoteConflict(false)
        setPersistenceEnabled(true)
        setIsLoading(false); setIsRestoring(false); setError(null)
        setSessionFeedback({ kind: 'success', message: `Shared image loaded at revision ${snapshot.revision}. Changes save locally and sync to the shared workspace.` })
      }
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl)
        if (activeObjectUrlRef.current === objectUrl) activeObjectUrlRef.current = null
        if (cancelled || requestId !== loadRequestRef.current) return
        setError('The shared image could not be decoded in this browser.')
        setIsLoading(false); setIsRestoring(false)
      }
      image.src = objectUrl
    }).catch((cause: unknown) => {
      if (cancelled || requestId !== loadRequestRef.current) return
      if (cause instanceof ResourceApiError && cause.status === 401) { onSessionExpired(); setSessionFeedback({ kind: 'error', message: 'Your sign-in has expired. The local annotation session remains available.' }) }
      else setSessionFeedback({ kind: 'error', message: errorMessage(cause, 'Could not load the shared image or annotation snapshot.') })
      setIsLoading(false); setIsRestoring(false)
    })
    return () => { cancelled = true; loadRequestRef.current += 1 }
  }, [onSessionExpired, remoteImage])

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

  useEffect(() => {
    if (!remoteImage || remoteReadyId !== remoteImage.image.id || remoteRevisionRef.current === null || !loadedImage || loadedImage.remoteImageId !== remoteImage.image.id || isRestoring) return
    const signature = JSON.stringify(annotations)
    if (signature === remoteSavedSignatureRef.current) return
    const timer = window.setTimeout(async () => {
      if (remoteSaveInFlightRef.current) return
      remoteSaveInFlightRef.current = true
      try {
        await pendingSaveRef.current?.catch(() => undefined)
        const classIdByName = new Map(remoteImage.classes.map((annotationClass) => [annotationClass.name, annotationClass.id]))
        const serverAnnotations = annotations.map(({ id, label, x, y, width, height }) => {
          const classId = classIdByName.get(label)
          if (!classId) throw new Error(`The class “${label}” is unavailable in this project. The local draft is preserved.`)
          return { id, classId, x, y, width, height }
        })
        const saved = await replaceAnnotationSnapshot(remoteImage.image.id, { expectedRevision: remoteRevisionRef.current!, sourceSha256: remoteImage.image.sha256, annotations: serverAnnotations })
        remoteSavedSignatureRef.current = signature
        remoteRevisionRef.current = saved.revision
        setRemoteRevision(saved.revision)
        setSessionFeedback({ kind: 'success', message: `Shared annotations saved at revision ${saved.revision}; a local copy is also stored in this browser.` })
      } catch (cause) {
        if (cause instanceof AnnotationConflictError && cause.currentRevision !== undefined) {
          setRemoteConflict(true)
          setSessionFeedback({ kind: 'error', message: `Another editor saved revision ${cause.currentRevision}. Your draft remains saved locally; export it or reload the server version to resolve the conflict.` })
        } else {
          if (cause instanceof ResourceApiError && cause.status === 401) { onSessionExpired(); setSessionFeedback({ kind: 'error', message: 'Your sign-in expired. Your annotation draft remains saved locally.' }) }
          else setSessionFeedback({ kind: 'error', message: errorMessage(cause, 'Shared save failed. Your annotation draft remains saved locally.') })
        }
      } finally {
        remoteSaveInFlightRef.current = false
      }
    }, 700)
    return () => window.clearTimeout(timer)
  }, [annotations, isRestoring, loadedImage, onSessionExpired, remoteImage, remoteReadyId, remoteRevision])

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

  async function reloadSharedAnnotations() {
    if (!remoteImage) return
    try {
      const snapshot = await getAnnotationSnapshot(remoteImage.image.id)
      const classById = new Map(remoteImage.classes.map((annotationClass) => [annotationClass.id, annotationClass]))
      const mapped = snapshot.annotations.map((annotation) => {
        const annotationClass = classById.get(annotation.classId)
        if (!annotationClass) throw new Error('The shared revision includes an unavailable project class.')
        return { ...annotation, label: annotationClass.name }
      })
      dispatchAnnotationHistory({ type: 'replace', snapshot: { annotations: mapped, selectedAnnotationId: null } })
      const signature = JSON.stringify(mapped)
      remoteSavedSignatureRef.current = signature
      remoteRevisionRef.current = snapshot.revision
      setRemoteRevision(snapshot.revision)
      setRemoteConflict(false)
      setSessionFeedback({ kind: 'success', message: `Reloaded shared revision ${snapshot.revision}.` })
    } catch (cause) {
      setSessionFeedback({ kind: 'error', message: errorMessage(cause, 'Could not reload the shared revision.') })
    }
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
      if (!imageDimensionsMatch(imported.image, {
        width: loadedImage.element.naturalWidth,
        height: loadedImage.element.naturalHeight,
      })) {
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
            labelColors={Object.fromEntries((remoteImage?.classes ?? []).map((annotationClass) => [annotationClass.name, annotationClass.color]))}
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
          {remoteRevision !== null && loadedImage?.remoteImageId === remoteImage?.image.id && <span className="session-feedback">Shared revision {remoteRevision}</span>}
          {sessionFeedback && (
            <span className={sessionFeedback.kind === 'error' ? 'session-feedback session-feedback-error' : 'session-feedback'} role={sessionFeedback.kind === 'error' ? 'alert' : 'status'}>
              {sessionFeedback.message}
            </span>
          )}
        </div>
        <div className="session-toolbar-actions">
          {remoteConflict && <Button variant="outlined" size="small" onClick={() => void reloadSharedAnnotations()}>Reload shared version</Button>}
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
          availableLabels={remoteImage?.classes.map((annotationClass) => annotationClass.name)}
          labelColors={Object.fromEntries((remoteImage?.classes ?? []).map((annotationClass) => [annotationClass.name, annotationClass.color]))}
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
