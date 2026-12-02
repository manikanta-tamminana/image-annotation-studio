import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'
import {
  authenticateSession,
  buildClearedSessionCookie,
  buildSessionCookie,
  createSession,
  readSessionCookie,
  revokeSession,
  verifySessionCsrfToken,
} from './sessionService.js'
import { AnnotationValidationError } from '../domain/annotationValidation.js'

const userId = '10000000-0000-4000-8000-000000000001'
const sessionId = '20000000-0000-4000-8000-000000000002'
const sessionToken = 's'.repeat(43)
const csrfToken = 'c'.repeat(43)
const now = new Date('2026-12-02T00:00:00.000Z')

describe('createSession', () => {
  it('stores only token digests and returns opaque values once', async () => {
    const database = fakePool({ createResult: { id: sessionId } })
    const created = await createSession(database.pool, userId, 3600, now)
    const [storedUserId, storedSessionHash, storedCsrfHash, createdAt, expiresAt] = database.query.mock.calls[0]?.[1] ?? []

    expect(created).toMatchObject({ sessionId, userId, expiresAt: '2026-12-02T01:00:00.000Z' })
    expect(created.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(created.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(storedUserId).toBe(userId)
    expect(storedSessionHash).toBe(sha256(created.sessionToken))
    expect(storedCsrfHash).toBe(sha256(created.csrfToken))
    expect(database.query.mock.calls[0]?.[0]).toContain('INSERT INTO user_sessions')
    expect(createdAt).toEqual(now)
    expect(expiresAt).toEqual(new Date('2026-12-02T01:00:00.000Z'))
    expect(database.query.mock.calls[0]?.[1]).not.toContain(created.sessionToken)
    expect(database.query.mock.calls[0]?.[1]).not.toContain(created.csrfToken)
  })

  it('rejects invalid user IDs and excessive or short lifetimes', async () => {
    const database = fakePool()
    await expect(createSession(database.pool, 'not-a-uuid')).rejects.toMatchObject({ path: 'userId' })
    await expect(createSession(database.pool, userId, 60)).rejects.toBeInstanceOf(AnnotationValidationError)
    await expect(createSession(database.pool, userId, 31 * 24 * 60 * 60)).rejects.toBeInstanceOf(AnnotationValidationError)
    expect(database.query).not.toHaveBeenCalled()
  })
})

describe('authenticateSession', () => {
  it('hashes valid opaque tokens and returns only active sessions', async () => {
    const database = fakePool({ authResult: [{ sessionId, userId, expiresAt: new Date('2026-12-02T01:00:00.000Z') }] })
    await expect(authenticateSession(database.pool, sessionToken, now)).resolves.toEqual({
      sessionId,
      userId,
      expiresAt: '2026-12-02T01:00:00.000Z',
    })
    expect(database.query.mock.calls[0]?.[1]).toEqual([sha256(sessionToken), now])
    expect(database.query.mock.calls[0]?.[0]).toContain('revoked_at IS NULL AND expires_at > $2')
  })

  it('does not query for malformed or ambiguous tokens', async () => {
    const database = fakePool()
    await expect(authenticateSession(database.pool, 'bad-token', now)).resolves.toBeNull()
    await expect(authenticateSession(database.pool, null, now)).resolves.toBeNull()
    expect(database.query).not.toHaveBeenCalled()
  })
})

describe('verifySessionCsrfToken', () => {
  it('compares the supplied CSRF token digest in constant time', async () => {
    const database = fakePool({ csrfHash: sha256(csrfToken) })
    await expect(verifySessionCsrfToken(database.pool, sessionId, csrfToken, now)).resolves.toBe(true)
    expect(database.query.mock.calls[0]?.[1]).toEqual([sessionId, now])
    const wrong = fakePool({ csrfHash: sha256('x'.repeat(43)) })
    await expect(verifySessionCsrfToken(wrong.pool, sessionId, csrfToken, now)).resolves.toBe(false)
  })
})

describe('session cookies', () => {
  it('builds host-only secure cookies and matching clear headers', () => {
    const secure = buildSessionCookie(sessionToken, { secure: true, maxAgeSeconds: 3600 })
    expect(secure).toContain('__Host-ias_session=')
    expect(secure).toContain('; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600; Secure')
    expect(secure).not.toContain('Domain=')
    expect(buildClearedSessionCookie(true)).toBe('__Host-ias_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure')
  })

  it('reads exactly one correctly named cookie and rejects duplicates', () => {
    expect(readSessionCookie(`theme=dark; ias_session=${sessionToken}`, false)).toBe(sessionToken)
    expect(readSessionCookie(`ias_session=${sessionToken}; ias_session=${sessionToken}`, false)).toBeNull()
    expect(readSessionCookie(`__Host-ias_session=${sessionToken}`, false)).toBeNull()
    expect(readSessionCookie('ias_session=bad%', false)).toBeNull()
  })
})

describe('revokeSession', () => {
  it('revokes one session and is idempotent', async () => {
    const database = fakePool({ rowCounts: [1, 0] })
    await expect(revokeSession(database.pool, sessionId, userId, now)).resolves.toBe(true)
    await expect(revokeSession(database.pool, sessionId, userId, now)).resolves.toBe(false)
    expect(database.query.mock.calls[0]?.[0]).toContain('id = $1 AND user_id = $2 AND revoked_at IS NULL')
    expect(database.query.mock.calls[0]?.[1]).toEqual([sessionId, userId, now])
  })
})

function fakePool(options: {
  createResult?: { id: string }
  authResult?: Array<{ sessionId: string; userId: string; expiresAt: Date }>
  csrfHash?: string
  rowCounts?: number[]
} = {}) {
  const query = vi.fn(async (sql: string, _values?: unknown[]) => {
    if (sql.includes('INSERT INTO user_sessions')) return { rows: options.createResult ? [options.createResult] : [] }
    if (sql.includes('SELECT id AS "sessionId"')) return { rows: options.authResult ?? [] }
    if (sql.includes('SELECT csrf_token_hash')) return {
      rows: options.csrfHash ? [{ csrf_token_hash: options.csrfHash }] : [],
    }
    if (sql.includes('UPDATE user_sessions')) return { rows: [], rowCount: options.rowCounts?.shift() ?? 0 }
    return { rows: [] }
  })
  const pool = { query } as unknown as Pool
  return { pool, query }
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex')
}
