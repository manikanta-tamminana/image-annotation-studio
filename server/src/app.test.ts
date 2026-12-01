import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from './app.js'
import type { DatabaseHealth } from './database/connection.js'
import { AnnotationServiceError } from './domain/annotationService.js'
import { AnnotationValidationError } from './domain/annotationValidation.js'
import type { AnnotationRouteDependencies } from './routes/annotationRoutes.js'

describe('health API', () => {
  let closeApp: (() => Promise<void>) | undefined

  afterEach(async () => {
    await closeApp?.()
    closeApp = undefined
  })

  it('reports liveness without exposing dependency details', async () => {
    const app = buildApp({ database: null, logger: false })
    closeApp = () => app.close()

    const response = await app.inject('/api/v1/health/live')

    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ status: 'ok' })
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.headers['x-content-type-options']).toBe('nosniff')
  })

  it('returns a structured unavailable response when the database is not configured', async () => {
    const app = buildApp({ database: null, logger: false })
    closeApp = () => app.close()

    const response = await app.inject('/api/v1/health/ready')

    expect(response.statusCode).toBe(503)
    expect(response.headers['content-type']).toContain('application/problem+json')
    expect(response.json()).toMatchObject({
      status: 503,
      code: 'DEPENDENCY_UNAVAILABLE',
      detail: 'Database is not configured.',
    })
  })

  it('checks the database before reporting readiness', async () => {
    const check = vi.fn<DatabaseHealth['check']>().mockResolvedValue(undefined)
    const database: DatabaseHealth = { check, close: vi.fn().mockResolvedValue(undefined) }
    const app = buildApp({ database, logger: false })
    closeApp = () => app.close()

    const response = await app.inject('/api/v1/health/ready')

    expect(check).toHaveBeenCalledOnce()
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ status: 'ready' })
  })

  it('returns a sanitized readiness failure when the database check throws', async () => {
    const check = vi.fn<DatabaseHealth['check']>().mockRejectedValue(new Error('private connection detail'))
    const database: DatabaseHealth = { check, close: vi.fn().mockResolvedValue(undefined) }
    const app = buildApp({ database, logger: false })
    closeApp = () => app.close()

    const response = await app.inject('/api/v1/health/ready')

    expect(response.statusCode).toBe(503)
    expect(response.body).not.toContain('private connection detail')
    expect(response.json()).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' })
  })

  it('uses the same problem shape for unknown routes', async () => {
    const app = buildApp({ database: null, logger: false })
    closeApp = () => app.close()

    const response = await app.inject('/api/v1/does-not-exist')

    expect(response.statusCode).toBe(404)
    expect(response.json()).toMatchObject({ status: 404, code: 'NOT_FOUND' })
  })
})

describe('annotation routes with an injected trusted auth adapter', () => {
  let closeApp: (() => Promise<void>) | undefined

  afterEach(async () => {
    await closeApp?.()
    closeApp = undefined
  })

  it('returns the authenticated workspace annotation snapshot', async () => {
    const dependencies = annotationDependencies()
    const app = buildApp({ database: null, annotationRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const response = await app.inject('/api/v1/images/20000000-0000-4000-8000-000000000002/annotations')

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ imageId: '20000000-0000-4000-8000-000000000002', revision: 3 })
    expect(dependencies.service.get).toHaveBeenCalledWith(
      { userId: '10000000-0000-4000-8000-000000000001' },
      '20000000-0000-4000-8000-000000000002',
    )
  })

  it('requires a trusted actor before reading or writing', async () => {
    const dependencies = annotationDependencies()
    dependencies.authenticate = vi.fn(async () => null)
    const app = buildApp({ database: null, annotationRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/images/20000000-0000-4000-8000-000000000002/annotations',
      payload: { expectedRevision: 0, sourceSha256: 'a'.repeat(64), annotations: [] },
    })

    expect(response.statusCode).toBe(401)
    expect(response.json()).toMatchObject({ code: 'UNAUTHENTICATED' })
    expect(dependencies.service.replace).not.toHaveBeenCalled()
  })

  it('passes the source digest and expected revision to atomic replacement', async () => {
    const dependencies = annotationDependencies()
    const app = buildApp({ database: null, annotationRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/images/20000000-0000-4000-8000-000000000002/annotations',
      payload: { expectedRevision: 2, sourceSha256: 'a'.repeat(64), annotations: [] },
    })

    expect(response.statusCode).toBe(200)
    expect(dependencies.service.replace).toHaveBeenCalledWith({
      userId: '10000000-0000-4000-8000-000000000001',
      imageId: '20000000-0000-4000-8000-000000000002',
      expectedRevision: 2,
      sourceSha256: 'a'.repeat(64),
      annotations: [],
    })
  })

  it('maps concurrency conflicts to a structured 409 response with the current revision', async () => {
    const dependencies = annotationDependencies()
    dependencies.service.replace = vi.fn(async () => {
      throw new AnnotationServiceError(409, 'REVISION_CONFLICT', 'Annotations changed.', 7)
    })
    const app = buildApp({ database: null, annotationRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/images/20000000-0000-4000-8000-000000000002/annotations',
      payload: { expectedRevision: 2, sourceSha256: 'a'.repeat(64), annotations: [] },
    })

    expect(response.statusCode).toBe(409)
    expect(response.headers['content-type']).toContain('application/problem+json')
    expect(response.json()).toMatchObject({ code: 'REVISION_CONFLICT', currentRevision: 7 })
  })

  it('returns a path-aware 422 for service validation errors', async () => {
    const dependencies = annotationDependencies()
    dependencies.service.replace = vi.fn(async () => {
      throw new AnnotationValidationError('Malformed checksum.', 'sourceSha256')
    })
    const app = buildApp({ database: null, annotationRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/images/20000000-0000-4000-8000-000000000002/annotations',
      payload: { expectedRevision: 2, sourceSha256: 'bad', annotations: [] },
    })

    expect(response.statusCode).toBe(422)
    expect(response.json()).toMatchObject({
      code: 'VALIDATION_ERROR',
      errors: [{ path: 'sourceSha256', message: 'Malformed checksum.' }],
    })
  })
})

function annotationDependencies(): AnnotationRouteDependencies {
  const actor = { userId: '10000000-0000-4000-8000-000000000001' }
  const snapshot = {
    imageId: '20000000-0000-4000-8000-000000000002',
    revision: 3,
    annotations: [],
  }
  return {
    authenticate: vi.fn(async () => actor),
    service: {
      get: vi.fn(async () => snapshot),
      replace: vi.fn(async () => snapshot),
    },
  }
}
