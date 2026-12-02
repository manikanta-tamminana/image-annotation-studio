import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import sharp, { type Metadata } from 'sharp'
import { PrivateImageStorage } from './imageStorage.js'
import type { ResourceActor } from './resourceService.js'
import { decodeTimeCursor, timePage, type ListOptions, type ListPage } from './pagination.js'

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024
export const MAX_IMAGE_PIXELS = 50_000_000
export const MAX_IMAGE_SIDE = 20_000

export type StoredImageRecord = {
  id: string
  projectId: string
  datasetId: string
  originalFilename: string
  mediaType: 'image/png' | 'image/jpeg'
  byteSize: number
  width: number
  height: number
  sha256: string
  createdAt: string
}

export class ImageServiceError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 413 | 415 | 422 | 503,
    readonly code: 'INVALID_IMAGE' | 'FORBIDDEN' | 'NOT_FOUND' | 'IMAGE_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE' | 'VALIDATION_ERROR' | 'IMAGE_STORAGE_UNAVAILABLE',
    message: string,
  ) {
    super(message)
    this.name = 'ImageServiceError'
  }
}

export class StoredImageContentError extends Error {
  constructor(readonly status: 404 | 503, readonly code: 'NOT_FOUND' | 'IMAGE_STORAGE_UNAVAILABLE', message: string) {
    super(message)
    this.name = 'StoredImageContentError'
  }
}

export async function uploadDatasetImage(
  pool: Pool,
  storage: PrivateImageStorage,
  actor: ResourceActor,
  datasetId: string,
  filenameInput: unknown,
  contentTypeInput: unknown,
  input: unknown,
): Promise<StoredImageRecord> {
  if (!Buffer.isBuffer(input)) throw new ImageServiceError(400, 'INVALID_IMAGE', 'Image request body must contain raw PNG or JPEG bytes.')
  if (input.byteLength === 0) throw new ImageServiceError(400, 'INVALID_IMAGE', 'Image file is empty.')
  if (input.byteLength > MAX_IMAGE_BYTES) throw new ImageServiceError(413, 'IMAGE_TOO_LARGE', `Image must be no larger than ${MAX_IMAGE_BYTES} bytes.`)
  const filename = validateFilename(filenameInput)

  const membership = await pool.query<{ role: string }>(`
    SELECT m.role
    FROM datasets d
    JOIN projects p ON p.id = d.project_id
    JOIN workspace_members m ON m.workspace_id = p.workspace_id
    WHERE d.id = $1 AND m.user_id = $2
  `, [datasetId, actor.userId])
  const role = membership.rows[0]?.role
  if (!role) throw new ImageServiceError(404, 'NOT_FOUND', 'Dataset not found.')
  if (!['owner', 'admin', 'annotator'].includes(role)) {
    throw new ImageServiceError(403, 'FORBIDDEN', 'This workspace role cannot upload images.')
  }

  const metadata = await inspectImage(input)
  const mediaType = metadata.format === 'png' ? 'image/png' : 'image/jpeg'
  if (contentTypeInput !== mediaType) {
    throw new ImageServiceError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must match the actual PNG or JPEG file format.')
  }
  const extension = metadata.format === 'png' ? 'png' : 'jpg'
  const width = metadata.orientation && metadata.orientation >= 5 && metadata.orientation <= 8
    ? metadata.height
    : metadata.width
  const height = metadata.orientation && metadata.orientation >= 5 && metadata.orientation <= 8
    ? metadata.width
    : metadata.height
  if (!width || !height || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
    throw new ImageServiceError(413, 'IMAGE_TOO_LARGE', 'Image dimensions exceed the supported safety limits.')
  }

  let objectKey: string
  try {
    objectKey = await storage.write(input, extension)
  } catch {
    throw new ImageServiceError(503, 'IMAGE_STORAGE_UNAVAILABLE', 'Image storage is temporarily unavailable.')
  }

  try {
    const result = await pool.query<StoredImageRecord>(`
      INSERT INTO images (
        project_id, dataset_id, original_filename, media_type, byte_size, width, height, sha256, object_key, created_by_user_id
      )
      SELECT d.project_id, d.id, $3, $4, $5, $6, $7, $8, $9, $2
      FROM datasets d
      JOIN projects p ON p.id = d.project_id
      JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = $2
      WHERE d.id = $1 AND m.role IN ('owner', 'admin', 'annotator')
      RETURNING id, project_id AS "projectId", dataset_id AS "datasetId", original_filename AS "originalFilename",
        media_type AS "mediaType", byte_size::integer AS "byteSize", width, height, sha256, created_at AS "createdAt"
    `, [datasetId, actor.userId, filename, mediaType, input.byteLength, width, height,
      createHash('sha256').update(input).digest('hex'), objectKey])
    const image = result.rows[0]
    if (!image) {
      await storage.remove(objectKey).catch(() => undefined)
      throw new ImageServiceError(404, 'NOT_FOUND', 'Dataset not found.')
    }
    return { ...image, createdAt: new Date(image.createdAt).toISOString() }
  } catch (error) {
    if (error instanceof ImageServiceError) throw error
    await storage.remove(objectKey).catch(() => undefined)
    throw error
  }
}

export async function getDatasetImageContent(
  pool: Pool,
  storage: PrivateImageStorage,
  actor: ResourceActor,
  imageId: string,
): Promise<{ image: StoredImageRecord; bytes: Buffer }> {
  const result = await pool.query<StoredImageRecord & { objectKey: string }>(`
    SELECT i.id, i.project_id AS "projectId", i.dataset_id AS "datasetId", i.original_filename AS "originalFilename",
      i.media_type AS "mediaType", i.byte_size::integer AS "byteSize", i.width, i.height, i.sha256,
      i.created_at AS "createdAt", i.object_key AS "objectKey"
    FROM images i
    JOIN projects p ON p.id = i.project_id
    JOIN workspace_members m ON m.workspace_id = p.workspace_id
    WHERE i.id = $1 AND m.user_id = $2
  `, [imageId, actor.userId])
  const row = result.rows[0]
  if (!row) throw new StoredImageContentError(404, 'NOT_FOUND', 'Image not found.')
  try {
    const bytes = await storage.read(row.objectKey)
    if (bytes.byteLength !== row.byteSize || createHash('sha256').update(bytes).digest('hex') !== row.sha256) {
      throw new Error('Stored image integrity check failed.')
    }
    const image: StoredImageRecord = {
      id: row.id,
      projectId: row.projectId,
      datasetId: row.datasetId,
      originalFilename: row.originalFilename,
      mediaType: row.mediaType,
      byteSize: row.byteSize,
      width: row.width,
      height: row.height,
      sha256: row.sha256,
      createdAt: new Date(row.createdAt).toISOString(),
    }
    return {
      image,
      bytes,
    }
  } catch {
    throw new StoredImageContentError(503, 'IMAGE_STORAGE_UNAVAILABLE', 'Image content is temporarily unavailable.')
  }
}

export async function listDatasetImages(
  pool: Pool,
  actor: ResourceActor,
  datasetId: string,
  options: ListOptions = { limit: 50, cursor: null },
): Promise<ListPage<StoredImageRecord>> {
  const cursor = decodeTimeCursor(options.cursor)
  const result = await pool.query<StoredImageRecord & { _cursorCreatedAt: string }>(`
    SELECT i.id, i.project_id AS "projectId", i.dataset_id AS "datasetId", i.original_filename AS "originalFilename",
      i.media_type AS "mediaType", i.byte_size::integer AS "byteSize", i.width, i.height, i.sha256,
      i.created_at AS "createdAt", to_char(i.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "_cursorCreatedAt"
    FROM images i
    JOIN projects p ON p.id = i.project_id
    JOIN workspace_members m ON m.workspace_id = p.workspace_id
    WHERE i.dataset_id = $1 AND m.user_id = $2
      AND ($3::timestamptz IS NULL OR (i.created_at, i.id) < ($3::timestamptz, $4::uuid))
    ORDER BY i.created_at DESC, i.id DESC
    LIMIT $5
  `, [datasetId, actor.userId, cursor?.createdAt ?? null, cursor?.id ?? null, options.limit + 1])
  const membership = await pool.query(`
    SELECT 1 FROM datasets d
    JOIN projects p ON p.id = d.project_id
    JOIN workspace_members m ON m.workspace_id = p.workspace_id
    WHERE d.id = $1 AND m.user_id = $2
  `, [datasetId, actor.userId])
  if (membership.rowCount === 0) throw new ImageServiceError(404, 'NOT_FOUND', 'Dataset not found.')
  const page = timePage(result.rows, options.limit)
  return {
    data: page.data.map((image) => ({ ...image, createdAt: new Date(image.createdAt).toISOString() })),
    page: page.page,
  }
}

async function inspectImage(bytes: Buffer): Promise<Metadata> {
  try {
    const image = sharp(bytes, { failOn: 'warning', limitInputPixels: MAX_IMAGE_PIXELS, sequentialRead: true })
    const metadata = await image.metadata()
    if (metadata.format !== 'png' && metadata.format !== 'jpeg') {
      throw new ImageServiceError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Only valid PNG and JPEG images are supported.')
    }
    if (!metadata.width || !metadata.height) throw new ImageServiceError(400, 'INVALID_IMAGE', 'Image dimensions could not be read.')
    // Force a complete bounded decode so malformed/truncated pixel data is rejected before storage.
    await sharp(bytes, { failOn: 'warning', limitInputPixels: MAX_IMAGE_PIXELS, sequentialRead: true })
      .resize({ width: 1, height: 1, fit: 'inside' })
      .toBuffer()
    return metadata
  } catch (error) {
    if (error instanceof ImageServiceError) throw error
    if (isPixelLimitError(error)) throw new ImageServiceError(413, 'IMAGE_TOO_LARGE', 'Image dimensions exceed the supported safety limits.')
    throw new ImageServiceError(400, 'INVALID_IMAGE', 'The uploaded file is not a complete, valid PNG or JPEG image.')
  }
}

function validateFilename(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 255 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new ImageServiceError(422, 'VALIDATION_ERROR', 'Image filename must be 1–255 printable characters.')
  }
  const basename = value.replace(/\\/g, '/').split('/').at(-1)?.trim()
  if (!basename || basename === '.' || basename === '..' || basename.length > 255) {
    throw new ImageServiceError(422, 'VALIDATION_ERROR', 'Image filename is invalid.')
  }
  return basename
}

function isPixelLimitError(error: unknown): boolean {
  return error instanceof Error && /pixel limit|exceeds.*pixel/i.test(error.message)
}
