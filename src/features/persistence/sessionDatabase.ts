import type { Annotation } from '../annotations/types'

const DATABASE_NAME = 'image-annotation-studio'
const DATABASE_VERSION = 1
const SESSION_ID = 'active-session'
const SESSION_SCHEMA_VERSION = 1

type StoredSession = {
  id: typeof SESSION_ID
  schemaVersion: typeof SESSION_SCHEMA_VERSION
  imageId: typeof SESSION_ID
  filename: string
  width: number
  height: number
  annotations: Annotation[]
  savedAt: number
}

type StoredImage = {
  id: typeof SESSION_ID
  blob: Blob
}

export type SavedSession = Omit<StoredSession, 'id' | 'imageId' | 'savedAt'> & { imageBlob: Blob }

export async function saveSession(
  session: Omit<SavedSession, 'schemaVersion'>
): Promise<void> {
  const db = await openDatabase()

  try {
    const transaction = db.transaction(
      ['sessions', 'images'],
      'readwrite'
    )

    const completion = transactionComplete(transaction)

    transaction.objectStore('images').put({
      id: SESSION_ID,
      blob: session.imageBlob,
    } satisfies StoredImage)

    transaction.objectStore('sessions').put({
      id: SESSION_ID,
      schemaVersion: SESSION_SCHEMA_VERSION,
      imageId: SESSION_ID,
      filename: session.filename,
      width: session.width,
      height: session.height,
      annotations: session.annotations,
      savedAt: Date.now(),
    } satisfies StoredSession)

    await completion
  } finally {
    db.close()
  }
}

export async function loadSession(): Promise<SavedSession | null> {
  const db = await openDatabase()

  try {
    const transaction = db.transaction(
      ['sessions', 'images'],
      'readonly'
    )

    const completion = transactionComplete(transaction)

    const sessionRequest = transaction
      .objectStore('sessions')
      .get(SESSION_ID) as IDBRequest<StoredSession | undefined>

    const imageRequest = transaction
      .objectStore('images')
      .get(SESSION_ID) as IDBRequest<StoredImage | undefined>

    const [session, image] = await Promise.all([
      requestResult(sessionRequest),
      requestResult(imageRequest),
      completion,
    ])

    if (!session && !image) return null

    if (!session || !image) {
      throw new Error(
        'The saved session is incomplete. Clear it and upload the image again.'
      )
    }

    if (
      session.schemaVersion !== SESSION_SCHEMA_VERSION ||
      session.imageId !== SESSION_ID
    ) {
      throw new Error(
        'The saved session uses an unsupported format. Clear it and save again.'
      )
    }

    if (
      !(image.blob instanceof Blob) ||
      !session.filename ||
      !Number.isFinite(session.width) ||
      !Number.isFinite(session.height)
    ) {
      throw new Error(
        'The saved session is damaged. Clear it and save again.'
      )
    }

    return {
      schemaVersion: session.schemaVersion,
      filename: session.filename,
      width: session.width,
      height: session.height,
      annotations: session.annotations,
      imageBlob: image.blob,
    }
  } finally {
    db.close()
  }
}

export async function clearSession(): Promise<void> {
  const db = await openDatabase()

  try {
    const transaction = db.transaction(
      ['sessions', 'images'],
      'readwrite'
    )

    const completion = transactionComplete(transaction)

    transaction.objectStore('sessions').delete(SESSION_ID)
    transaction.objectStore('images').delete(SESSION_ID)

    await completion
  } finally {
    db.close()
  }
}

function openDatabase(): Promise<IDBDatabase> {
  if (!('indexedDB' in globalThis)) return Promise.reject(new Error('This browser does not support local session storage.'))

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
    let settled = false
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('images')) db.createObjectStore('images', { keyPath: 'id' })
    }
    request.onsuccess = () => {
      const db = request.result
      if (settled) {
        db.close()
        return
      }
      settled = true
      db.onversionchange = () => db.close()
      resolve(db)
    }
    request.onerror = () => {
      if (settled) return
      settled = true
      reject(request.error ?? new Error('Could not open local session storage.'))
    }
    request.onblocked = () => {
      if (settled) return
      settled = true
      reject(new Error('Local session storage is busy in another tab. Close the other tab and try again.'))
    }
  })
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Could not read local session data.'))
  })
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not update local session data.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('Local session update was cancelled.'))
  })
}
