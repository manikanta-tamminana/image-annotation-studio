import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from './app.js'
import type { DatabaseHealth } from './database/connection.js'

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
