import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { createCookieSessionAdapter } from './cookieSessionAdapter.js'

const userId = '10000000-0000-4000-8000-000000000001'
const sessionId = '20000000-0000-4000-8000-000000000002'
const sessionToken = 's'.repeat(43)
const csrfToken = 'c'.repeat(43)

describe('createCookieSessionAdapter', () => {
  it('authenticates the secure cookie and requires exact Origin plus session CSRF token', async () => {
    const database = fakePool()
    const adapter = createCookieSessionAdapter(database.pool, {
      secure: true,
      publicOrigin: 'https://studio.example.test',
    })
    const request = fakeRequest({
      cookie: `__Host-ias_session=${sessionToken}`,
      origin: 'https://studio.example.test',
      csrf: csrfToken,
    })

    const actor = await adapter.authenticate(request)
    expect(actor).toEqual({ userId, sessionId, expiresAt: '2026-12-02T01:00:00.000Z' })
    expect(await adapter.verifyMutation(request, actor!)).toBe(true)
    expect(database.query.mock.calls.map(([sql]) => sql)).toEqual(expect.arrayContaining([
      expect.stringContaining('session_token_hash'),
      expect.stringContaining('csrf_token_hash'),
    ]))
  })

  it('rejects cross-origin writes without querying the CSRF digest', async () => {
    const database = fakePool()
    const adapter = createCookieSessionAdapter(database.pool, {
      secure: false,
      publicOrigin: 'http://localhost:5173',
    })
    const actor = { userId, sessionId }
    const request = fakeRequest({ origin: 'https://attacker.example.test', csrf: csrfToken })

    await expect(adapter.verifyMutation(request, actor)).resolves.toBe(false)
    expect(database.query).not.toHaveBeenCalled()
  })

  it('rejects insecure public origins when secure cookies are required', () => {
    const database = fakePool()
    expect(() => createCookieSessionAdapter(database.pool, {
      secure: true,
      publicOrigin: 'http://studio.example.test',
    })).toThrow('require an HTTPS PUBLIC_ORIGIN')
  })
})

function fakeRequest(headers: {
  cookie?: string
  origin?: string
  csrf?: string
}): FastifyRequest {
  return {
    headers: {
      cookie: headers.cookie,
      origin: headers.origin,
      'x-csrf-token': headers.csrf,
    },
  } as unknown as FastifyRequest
}

function fakePool() {
  const query = vi.fn(async (sql: string, _values?: unknown[]) => {
    if (sql.includes('session_token_hash')) {
      return { rows: [{ sessionId, userId, expiresAt: new Date('2026-12-02T01:00:00.000Z') }] }
    }
    if (sql.includes('csrf_token_hash')) {
      return { rows: [{ csrf_token_hash: createHash('sha256').update(csrfToken).digest('hex') }] }
    }
    return { rows: [] }
  })
  return { pool: { query } as unknown as Pool, query }
}
