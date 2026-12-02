import type { FastifyInstance, FastifyReply } from 'fastify'
import type { Pool } from 'pg'
import type { CookieSessionAdapter } from '../auth/cookieSessionAdapter.js'
import type { AuthenticatedActor } from './annotationRoutes.js'
import {
  getDatasetImageContent,
  ImageServiceError,
  listDatasetImages,
  MAX_IMAGE_BYTES,
  StoredImageContentError,
  uploadDatasetImage,
  type StoredImageRecord,
} from '../domain/imageService.js'
import { PrivateImageStorage, type ImageStorage } from '../domain/imageStorage.js'
import { createS3ImageStorage } from '../domain/s3ImageStorage.js'
import { parseListOptions, type ListOptions, type ListPage } from '../domain/pagination.js'

export type ImageRouteDependencies = Pick<CookieSessionAdapter, 'authenticate' | 'verifyMutation'> & {
  storage: ImageStorage
  service: {
    list: (actor: AuthenticatedActor, datasetId: string, options: ListOptions) => Promise<ListPage<StoredImageRecord>>
    upload: (actor: AuthenticatedActor, datasetId: string, filename: string, contentType: string, bytes: unknown) => Promise<StoredImageRecord>
    getContent: (actor: AuthenticatedActor, imageId: string) => Promise<{ image: StoredImageRecord; bytes: Buffer }>
  }
}

export type ImageStorageOptions = { directory: string } | {
  bucket: string
  region: string
  endpoint?: string
  forcePathStyle?: boolean
}

export function createPostgresImageRoutes(pool: Pool, adapter: CookieSessionAdapter, storageOptions: ImageStorageOptions): ImageRouteDependencies {
  const storage = 'directory' in storageOptions
    ? new PrivateImageStorage(storageOptions.directory)
    : createS3ImageStorage(storageOptions)
  return {
    ...adapter,
    storage,
    service: {
      list: (actor, datasetId, options) => listDatasetImages(pool, actor, datasetId, options),
      upload: (actor, datasetId, filename, contentType, bytes) => uploadDatasetImage(
        pool, storage, actor, datasetId, filename, contentType, bytes,
      ),
      getContent: (actor, imageId) => getDatasetImageContent(pool, storage, actor, imageId),
    },
  }
}

export function registerImageRoutes(app: FastifyInstance, dependencies: ImageRouteDependencies): void {
  app.addContentTypeParser(['image/png', 'image/jpeg'], { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES }, (_request, body, done) => {
    done(null, body)
  })

  app.get<{ Params: { datasetId: string } }>('/api/v1/datasets/:datasetId/images', async (request, reply) => {
    const actor = await dependencies.authenticate(request)
    if (!actor) return sendProblem(reply, request.id, 401, 'UNAUTHENTICATED', 'Authentication required.')
    if (!isUuid(request.params.datasetId)) {
      return sendProblem(reply, request.id, 422, 'VALIDATION_ERROR', 'Dataset ID is invalid.', [{ path: 'datasetId', message: 'Dataset ID must be a UUID.' }])
    }
    try {
      return await dependencies.service.list(actor, request.params.datasetId, parseListOptions(request.query))
    } catch (error) {
      return handleImageError(error, reply, request.id)
    }
  })

  app.post<{ Params: { datasetId: string }; Body: unknown }>(
    '/api/v1/datasets/:datasetId/images',
    async (request, reply) => {
      const actor = await dependencies.authenticate(request)
      if (!actor) return sendProblem(reply, request.id, 401, 'UNAUTHENTICATED', 'Authentication required.')
      if (!await dependencies.verifyMutation(request, actor)) {
        return sendProblem(reply, request.id, 403, 'CSRF_INVALID', 'The request origin or CSRF token is invalid.')
      }
      if (!isUuid(request.params.datasetId)) {
        return sendProblem(reply, request.id, 422, 'VALIDATION_ERROR', 'Dataset ID is invalid.', [{ path: 'datasetId', message: 'Dataset ID must be a UUID.' }])
      }
      const filename = headerString(request.headers['x-image-filename'])
      if (!filename) {
        return sendProblem(reply, request.id, 422, 'VALIDATION_ERROR', 'Image filename is required.', [{ path: 'x-image-filename', message: 'Provide a printable filename header.' }])
      }
      const contentType = request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase()
      if (contentType !== 'image/png' && contentType !== 'image/jpeg') {
        return sendProblem(reply, request.id, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Only PNG and JPEG image bodies are accepted.')
      }
      try {
        const image = await dependencies.service.upload(actor, request.params.datasetId, filename, contentType, request.body)
        return reply.code(201).send(image)
      } catch (error) {
        return handleImageError(error, reply, request.id)
      }
    },
  )

  app.get<{ Params: { imageId: string } }>('/api/v1/images/:imageId/content', async (request, reply) => {
    const actor = await dependencies.authenticate(request)
    if (!actor) return sendProblem(reply, request.id, 401, 'UNAUTHENTICATED', 'Authentication required.')
    if (!isUuid(request.params.imageId)) {
      return sendProblem(reply, request.id, 422, 'VALIDATION_ERROR', 'Image ID is invalid.', [{ path: 'imageId', message: 'Image ID must be a UUID.' }])
    }
    try {
      const { image, bytes } = await dependencies.service.getContent(actor, request.params.imageId)
      return reply
        .type(image.mediaType)
        .header('content-length', String(bytes.byteLength))
        .header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(image.originalFilename)}`)
        .header('cache-control', 'private, no-store')
        .send(bytes)
    } catch (error) {
      return handleImageError(error, reply, request.id)
    }
  })
}

function handleImageError(error: unknown, reply: FastifyReply, requestId: string) {
  if (error instanceof ImageServiceError || error instanceof StoredImageContentError) {
    return sendProblem(reply, requestId, error.status, error.code, error.message,
      error.code === 'VALIDATION_ERROR' ? [{ path: 'filename', message: error.message }] : undefined)
  }
  throw error
}

function sendProblem(
  reply: FastifyReply,
  requestId: string,
  status: 400 | 401 | 403 | 404 | 413 | 415 | 422 | 503,
  code: string,
  detail: string,
  errors?: Array<{ path: string; message: string }>,
) {
  return reply.code(status).type('application/problem+json').send({
    type: 'about:blank', title: titleForStatus(status), status, code, detail, requestId, ...(errors ? { errors } : {}),
  })
}

function titleForStatus(status: number): string {
  switch (status) {
    case 400: return 'Invalid image'
    case 401: return 'Authentication required'
    case 403: return 'Forbidden'
    case 404: return 'Not found'
    case 413: return 'Image too large'
    case 415: return 'Unsupported media type'
    case 422: return 'Validation failed'
    default: return 'Image storage unavailable'
  }
}

function isUuid(value: string): boolean { return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) }
function headerString(value: string | string[] | undefined): string | null { return typeof value === 'string' ? value : null }
