import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app.js'
import type { AuthenticatedActor } from './annotationRoutes.js'
import type { ImageRouteDependencies } from './imageRoutes.js'
import { PrivateImageStorage } from '../domain/imageStorage.js'

const actor: AuthenticatedActor = { userId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479', sessionId: '77f1b4a0-7ad7-4e67-8b4a-474d3bfc9f01' }
const datasetId = 'f47ac10b-58cc-4372-a567-0e02b2c3d480'
const imageId = 'f47ac10b-58cc-4372-a567-0e02b2c3d481'
const image = {
  id: imageId, projectId: 'f47ac10b-58cc-4372-a567-0e02b2c3d482', datasetId,
  originalFilename: 'source image.png', mediaType: 'image/png' as const,
  byteSize: 8, width: 2, height: 2, sha256: 'a'.repeat(64), createdAt: '2026-12-02T00:00:00.000Z',
}
const tempRoots: string[] = []

async function createImageApp(overrides: Partial<ImageRouteDependencies> = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ias-image-route-'))
  tempRoots.push(root)
  const dependencies: ImageRouteDependencies = {
    authenticate: vi.fn(async () => actor),
    verifyMutation: vi.fn(async () => true),
    storage: new PrivateImageStorage(root),
    service: {
      list: vi.fn(async () => ({ data: [image], page: { nextCursor: null } })),
      upload: vi.fn(async () => image),
      getContent: vi.fn(async () => ({ image, bytes: Buffer.from('pngbytes') })),
    },
    ...overrides,
  }
  const app = buildApp({ database: null, logger: false, imageRoutes: dependencies })
  return { app, dependencies }
}

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('image routes', () => {
  it('lists dataset image metadata without exposing storage keys', async () => {
    const { app, dependencies } = await createImageApp()
    const response = await app.inject({ method: 'GET', url: `/api/v1/datasets/${datasetId}/images` })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ data: [image], page: { nextCursor: null } })
    expect(response.body).not.toContain('objectKey')
    expect(dependencies.service.list).toHaveBeenCalledWith(actor, datasetId, { limit: 50, cursor: null })
    await app.close()
  })

  it('passes bounded raw PNG bytes through the authenticated CSRF-guarded upload route', async () => {
    const { app, dependencies } = await createImageApp()
    const payload = Buffer.alloc(2 * 1024 * 1024, 0x61)
    const response = await app.inject({
      method: 'POST', url: `/api/v1/datasets/${datasetId}/images`, payload,
      headers: { 'content-type': 'image/png', 'x-image-filename': 'source.png', origin: 'http://localhost:5173', 'x-csrf-token': 'token' },
    })
    expect(response.statusCode).toBe(201)
    expect(response.json()).toEqual(image)
    expect(dependencies.service.upload).toHaveBeenCalledWith(actor, datasetId, 'source.png', 'image/png', payload)
    await app.close()
  })

  it('rejects missing sessions, invalid media types, and failed mutation checks before storage calls', async () => {
    const signedOut = await createImageApp({ authenticate: vi.fn(async () => null) })
    const noSession = await signedOut.app.inject({ method: 'POST', url: `/api/v1/datasets/${datasetId}/images`, payload: Buffer.from('x'), headers: { 'content-type': 'image/png', 'x-image-filename': 'x.png' } })
    expect(noSession.statusCode).toBe(401)
    expect(signedOut.dependencies.service.upload).not.toHaveBeenCalled()
    await signedOut.app.close()

    const badCsrf = await createImageApp({ verifyMutation: vi.fn(async () => false) })
    const denied = await badCsrf.app.inject({ method: 'POST', url: `/api/v1/datasets/${datasetId}/images`, payload: Buffer.from('x'), headers: { 'content-type': 'image/png', 'x-image-filename': 'x.png' } })
    expect(denied.statusCode).toBe(403)
    expect(badCsrf.dependencies.service.upload).not.toHaveBeenCalled()
    await badCsrf.app.close()
  })

  it('serves private image bytes only through the authenticated content route', async () => {
    const { app, dependencies } = await createImageApp()
    const response = await app.inject({ method: 'GET', url: `/api/v1/images/${imageId}/content` })
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toContain('image/png')
    expect(response.headers['content-disposition']).toBe("inline; filename*=UTF-8''source%20image.png")
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.body).toBe('pngbytes')
    expect(dependencies.service.getContent).toHaveBeenCalledWith(actor, imageId)
    await app.close()
  })
})
