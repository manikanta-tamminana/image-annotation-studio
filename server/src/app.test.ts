import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from './app.js'
import type { DatabaseHealth } from './database/connection.js'
import { AnnotationServiceError } from './domain/annotationService.js'
import { AnnotationValidationError } from './domain/annotationValidation.js'
import type { AnnotationRouteDependencies } from './routes/annotationRoutes.js'
import type { SessionRouteDependencies } from './routes/sessionRoutes.js'
import type { OidcRouteDependencies } from './routes/oidcRoutes.js'
import type { Pool } from 'pg'
import type { OidcProvider } from './auth/openIdProvider.js'
import { readOidcFlowCookie } from './auth/oidcStateCookie.js'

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

  it('rejects mutations when the injected origin/CSRF verifier fails', async () => {
    const dependencies = annotationDependencies()
    dependencies.verifyMutation = vi.fn(async () => false)
    const app = buildApp({ database: null, annotationRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const response = await app.inject({
      method: 'PUT',
      url: '/api/v1/images/20000000-0000-4000-8000-000000000002/annotations',
      payload: { expectedRevision: 2, sourceSha256: 'a'.repeat(64), annotations: [] },
    })

    expect(response.statusCode).toBe(403)
    expect(response.json()).toMatchObject({ code: 'CSRF_INVALID' })
    expect(dependencies.service.replace).not.toHaveBeenCalled()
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
    verifyMutation: vi.fn(async () => true),
    service: {
      get: vi.fn(async () => snapshot),
      replace: vi.fn(async () => snapshot),
    },
  }
}

describe('optional session routes', () => {
  let closeApp: (() => Promise<void>) | undefined

  afterEach(async () => {
    await closeApp?.()
    closeApp = undefined
  })

  it('returns the current user profile and workspace memberships', async () => {
    const dependencies = sessionDependencies()
    const app = buildApp({ database: null, sessionRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const response = await app.inject('/api/v1/session')

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      userId: '10000000-0000-4000-8000-000000000001',
      displayName: 'Studio User',
      memberships: [{ workspaceId: '50000000-0000-4000-8000-000000000005', role: 'annotator' }],
      expiresAt: '2026-12-02T01:00:00.000Z',
    })
  })

  it('revokes an authenticated session and clears its cookie after CSRF verification', async () => {
    const dependencies = sessionDependencies()
    const app = buildApp({ database: null, sessionRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/session/logout',
      headers: { origin: 'https://studio.example.test', 'x-csrf-token': 'c'.repeat(43) },
    })

    expect(response.statusCode).toBe(204)
    expect(response.headers['set-cookie']).toEqual(expect.arrayContaining([
      expect.stringContaining('__Host-ias_session='),
      expect.stringContaining('__Host-ias_csrf=;'),
    ]))
    expect((response.headers['set-cookie'] as string[]).every((cookie) => cookie.includes('Max-Age=0'))).toBe(true)
    expect(dependencies.service.revoke).toHaveBeenCalledOnce()
  })

  it('does not revoke when mutation verification fails', async () => {
    const dependencies = sessionDependencies()
    dependencies.verifyMutation = vi.fn(async () => false)
    const app = buildApp({ database: null, sessionRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const response = await app.inject({ method: 'POST', url: '/api/v1/session/logout' })

    expect(response.statusCode).toBe(403)
    expect(response.json()).toMatchObject({ code: 'CSRF_INVALID' })
    expect(dependencies.service.revoke).not.toHaveBeenCalled()
  })
})

function sessionDependencies(): SessionRouteDependencies {
  const actor = {
    userId: '10000000-0000-4000-8000-000000000001',
    sessionId: '20000000-0000-4000-8000-000000000002',
    expiresAt: '2026-12-02T01:00:00.000Z',
  }
  return {
    authenticate: vi.fn(async () => actor),
    verifyMutation: vi.fn(async () => true),
    secureCookie: true,
    service: {
      getProfile: vi.fn(async () => ({
        userId: actor.userId,
        displayName: 'Studio User',
        memberships: [{ workspaceId: '50000000-0000-4000-8000-000000000005', workspaceName: 'Workspace', role: 'annotator' }],
      })),
      revoke: vi.fn(async () => undefined),
    },
  }
}

describe('optional OpenID Connect routes', () => {
  let closeApp: (() => Promise<void>) | undefined

  afterEach(async () => {
    await closeApp?.()
    closeApp = undefined
  })

  it('starts an authorization-code flow with an encrypted HttpOnly browser-bound transaction', async () => {
    const dependencies = oidcDependencies()
    const app = buildApp({ database: null, oidcRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const response = await app.inject('/api/v1/auth/login')

    expect(response.statusCode).toBe(302)
    expect(response.headers.location).toMatch(/^https:\/\/issuer\.example\.test\/authorize\?state=/)
    expect(response.headers['set-cookie']).toContain('__Host-ias_oidc_flow=')
    expect(response.headers['set-cookie']).toContain('HttpOnly')
    expect(response.headers['set-cookie']).toContain('SameSite=Lax')
  })

  it('verifies callback state, links identity, creates session, and sets cookies', async () => {
    const dependencies = oidcDependencies()
    const app = buildApp({ database: null, oidcRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const login = await app.inject('/api/v1/auth/login')
    const setCookie = login.headers['set-cookie']
    const stateCookie = Array.isArray(setCookie) ? setCookie[0] : setCookie
    const cookiePair = stateCookie?.split(';')[0]
    const encryptedValue = cookiePair?.slice(cookiePair.indexOf('=') + 1)
    const flowCookie = readOidcFlowCookie(`__Host-ias_oidc_flow=${encryptedValue}`, true)
    expect(flowCookie).toBeTruthy()
    const { unsealOidcTransaction } = await import('./auth/oidcStateCookie.js')
    const transaction = unsealOidcTransaction(flowCookie!, dependencies.stateEncryptionKey)
    expect(transaction).toBeTruthy()

    const callback = await app.inject({
      url: `/api/v1/auth/callback?code=temporary-code&state=${transaction?.state}`,
      headers: { cookie: `__Host-ias_oidc_flow=${flowCookie}` },
    })

    expect(callback.statusCode).toBe(303)
    expect(callback.headers.location).toBe('https://studio.example.test/')
    const cookies = callback.headers['set-cookie']
    expect(cookies).toEqual(expect.arrayContaining([
      expect.stringContaining('__Host-ias_session='),
      expect.stringContaining('__Host-ias_csrf='),
      expect.stringContaining('__Host-ias_oidc_flow=;'),
    ]))
    expect(dependencies.provider.verifyAuthorizationResponse).toHaveBeenCalledOnce()
  })

  it('rejects a missing browser-bound state cookie before identity or session writes', async () => {
    const dependencies = oidcDependencies()
    const app = buildApp({ database: null, oidcRoutes: dependencies, logger: false })
    closeApp = () => app.close()

    const response = await app.inject('/api/v1/auth/callback?code=temporary-code&state=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')

    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ code: 'AUTH_CALLBACK_INVALID' })
    expect(dependencies.provider.verifyAuthorizationResponse).not.toHaveBeenCalled()
    expect(dependencies.pool.query).not.toHaveBeenCalled()
  })
})

function oidcDependencies(): OidcRouteDependencies & { provider: OidcProvider & { verifyAuthorizationResponse: ReturnType<typeof vi.fn> } } {
  const key = 'a'.repeat(64)
  const client = {
    async query(sql: string) {
      const normalized = sql.replace(/\s+/g, ' ').trim()
      if (normalized.includes('FROM identity_links')) return { rows: [] }
      if (normalized.includes('INSERT INTO users')) return { rows: [{ id: '10000000-0000-4000-8000-000000000001', display_name: 'OIDC User' }] }
      return { rows: [] }
    },
    release: vi.fn(),
  }
  const pool = {
    connect: vi.fn(async () => client),
    query: vi.fn(async (sql: string) => {
      if (sql.includes('INSERT INTO user_sessions')) return { rows: [{ id: '20000000-0000-4000-8000-000000000002' }] }
      return { rows: [] }
    }),
  } as unknown as Pool
  const provider: OidcProvider = {
    createAuthorizationUrl: vi.fn(async (transaction) => new URL(
      `https://issuer.example.test/authorize?state=${transaction.state}`,
    )),
    verifyAuthorizationResponse: vi.fn(async (_callbackUrl, _transaction) => ({
      issuer: 'https://issuer.example.test',
      subject: 'verified-subject',
      displayName: 'OIDC User',
      email: 'verified@example.test',
      emailVerified: true,
    })),
  }
  return {
    pool,
    provider: provider as OidcProvider & { verifyAuthorizationResponse: ReturnType<typeof vi.fn> },
    publicOrigin: 'https://studio.example.test',
    redirectUri: 'https://studio.example.test/api/v1/auth/callback',
    stateEncryptionKey: key,
    secureCookies: true,
  }
}
