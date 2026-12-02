import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { uploadDatasetImage, getDatasetImageContent, type StoredImageRecord } from './imageService.js'
import { PrivateImageStorage } from './imageStorage.js'
import type { Pool } from 'pg'

const userId = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'
const datasetId = 'f47ac10b-58cc-4372-a567-0e02b2c3d480'
const imageId = 'f47ac10b-58cc-4372-a567-0e02b2c3d481'
const createdAt = new Date('2026-12-02T00:00:00.000Z')
const roots: string[] = []

async function createStorage() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ias-image-service-'))
  roots.push(root)
  return { root, storage: new PrivateImageStorage(root) }
}

function createPool(role: string | null, record: Record<string, unknown>) {
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    if (sql.includes('SELECT m.role')) return { rows: role ? [{ role }] : [], rowCount: role ? 1 : 0 }
    if (sql.includes('INSERT INTO images')) {
      if (values) {
        record.originalFilename = String(values[2])
        record.mediaType = String(values[3])
        record.byteSize = Number(values[4])
        record.width = Number(values[5])
        record.height = Number(values[6])
        record.sha256 = String(values[7])
      }
      if (values?.[8]) record.objectKey = String(values[8])
      const publicRecord = { ...record }
      delete publicRecord.objectKey
      return { rows: [publicRecord], rowCount: 1 }
    }
    if (sql.includes('SELECT i.id')) return { rows: [record], rowCount: 1 }
    throw new Error(`Unexpected SQL in image test: ${sql}`)
  })
  return { pool: { query } as unknown as Pool, query }
}

function record(objectKey: string): StoredImageRecord & { objectKey: string } {
  return {
    id: imageId, projectId: datasetId, datasetId, originalFilename: 'source.png', mediaType: 'image/png',
    byteSize: 100, width: 8, height: 6, sha256: 'a'.repeat(64), createdAt: createdAt.toISOString(), objectKey,
  }
}

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('private image ingestion', () => {
  it('decodes PNG bytes, stores a random private object, and persists a server-computed checksum', async () => {
    const { storage, root } = await createStorage()
    const bytes = await sharp({ create: { width: 8, height: 6, channels: 4, background: '#bd4e71' } }).png().toBuffer()
    const savedRecord = record('f47ac10b-58cc-4372-a567-0e02b2c3d481.png')
    savedRecord.byteSize = bytes.byteLength
    savedRecord.sha256 = (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex')
    const { pool, query } = createPool('annotator', savedRecord)
    const image = await uploadDatasetImage(pool, storage, { userId }, datasetId, '../source.png', 'image/png', bytes)
    const files = await readdir(root)
    expect(image).toMatchObject({ id: imageId, originalFilename: 'source.png', mediaType: 'image/png', byteSize: bytes.length, width: 8, height: 6, sha256: savedRecord.sha256 })
    expect(image).not.toHaveProperty('objectKey')
    expect(files).toEqual([savedRecord.objectKey])
    expect(query.mock.calls[1]?.[1]?.[7]).toBe(savedRecord.sha256)
    const savedPath = path.join(root, savedRecord.objectKey)
    expect(await readFile(savedPath)).toEqual(bytes)
    expect((await stat(root)).mode & 0o777).toBe(0o700)
    expect((await stat(savedPath)).mode & 0o777).toBe(0o600)
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('rejects content-type spoofing and malformed files before writing bytes', async () => {
    const { storage, root } = await createStorage()
    const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#000000' } }).jpeg().toBuffer()
    const { pool } = createPool('owner', record('f47ac10b-58cc-4372-a567-0e02b2c3d481.jpg'))
    await expect(uploadDatasetImage(pool, storage, { userId }, datasetId, 'image.png', 'image/png', bytes))
      .rejects.toMatchObject({ status: 415, code: 'UNSUPPORTED_MEDIA_TYPE' })
    await expect(uploadDatasetImage(pool, storage, { userId }, datasetId, 'bad.png', 'image/png', Buffer.from('not an image')))
      .rejects.toMatchObject({ status: 400, code: 'INVALID_IMAGE' })
    expect(await readdir(root)).toEqual([])
  })

  it('accepts real JPEG bytes and records JPEG format and dimensions', async () => {
    const { storage } = await createStorage()
    const bytes = await sharp({ create: { width: 7, height: 5, channels: 3, background: '#277ca8' } }).jpeg().toBuffer()
    const savedRecord = record('f47ac10b-58cc-4372-a567-0e02b2c3d481.jpg')
    savedRecord.mediaType = 'image/jpeg'
    savedRecord.byteSize = bytes.byteLength
    const { pool } = createPool('admin', savedRecord)
    const image = await uploadDatasetImage(pool, storage, { userId }, datasetId, 'sample.jpg', 'image/jpeg', bytes)
    expect(image).toMatchObject({ mediaType: 'image/jpeg', width: 7, height: 5, byteSize: bytes.length })
  })

  it('denies reviewer upload before decoding and keeps out-of-scope dataset existence hidden', async () => {
    const { storage } = await createStorage()
    const bytes = Buffer.from('invalid')
    const reviewer = createPool('reviewer', record('unused.png'))
    await expect(uploadDatasetImage(reviewer.pool, storage, { userId }, datasetId, 'bad.png', 'image/png', bytes))
      .rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' })
    const outsider = createPool(null, record('unused.png'))
    await expect(uploadDatasetImage(outsider.pool, storage, { userId }, datasetId, 'bad.png', 'image/png', bytes))
      .rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' })
  })

  it('removes the private object if metadata persistence fails', async () => {
    const { storage, root } = await createStorage()
    const bytes = await sharp({ create: { width: 3, height: 3, channels: 3, background: '#000000' } }).png().toBuffer()
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT m.role')) return { rows: [{ role: 'owner' }], rowCount: 1 }
      throw new Error('database unavailable')
    })
    const pool = { query } as unknown as Pool
    await expect(uploadDatasetImage(pool, storage, { userId }, datasetId, 'sample.png', 'image/png', bytes))
      .rejects.toThrow('database unavailable')
    expect(await readdir(root)).toEqual([])
  })

  it('serves only membership-scoped bytes and does not expose the private key', async () => {
    const { storage } = await createStorage()
    const bytes = await sharp({ create: { width: 4, height: 5, channels: 3, background: '#277ca8' } }).png().toBuffer()
    const objectKey = await storage.write(bytes, 'png')
    const row = record(objectKey)
    row.byteSize = bytes.length
    row.sha256 = (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex')
    const { pool } = createPool('owner', row)
    const result = await getDatasetImageContent(pool, storage, { userId }, imageId)
    expect(result.bytes).toEqual(bytes)
    expect(result.image).not.toHaveProperty('objectKey')
    expect(result.image.sha256).toBe(row.sha256)
    await expect(storage.read('../outside.png')).rejects.toThrow('Invalid private image object key')
  })

  it('refuses to serve stored bytes when size or digest no longer matches metadata', async () => {
    const { storage } = await createStorage()
    const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#000000' } }).png().toBuffer()
    const objectKey = await storage.write(bytes, 'png')
    const row = record(objectKey)
    row.byteSize = bytes.length
    row.sha256 = '0'.repeat(64)
    const { pool } = createPool('owner', row)
    await expect(getDatasetImageContent(pool, storage, { userId }, imageId))
      .rejects.toMatchObject({ status: 503, code: 'IMAGE_STORAGE_UNAVAILABLE' })
  })
})
