import type { Pool } from 'pg'
import type { FastifyRequest } from 'fastify'
import type { AnnotationRouteDependencies } from '../routes/annotationRoutes.js'
import { authenticateSession, readSessionCookie, verifySessionCsrfToken } from './sessionService.js'

export type CookieSessionAdapter = Pick<AnnotationRouteDependencies, 'authenticate' | 'verifyMutation'>

/**
 * Connects opaque database sessions to the conditional annotation route adapter.
 * State-changing requests require both the configured exact Origin and a CSRF token
 * bound to the authenticated session.
 */
export function createCookieSessionAdapter(
  pool: Pool,
  options: { secure: boolean; publicOrigin: string },
): CookieSessionAdapter {
  const publicOrigin = normalizeOrigin(options.publicOrigin, options.secure)

  return {
    async authenticate(request: FastifyRequest) {
      const token = readSessionCookie(headerString(request.headers.cookie), options.secure)
      if (!token) return null
      const session = await authenticateSession(pool, token)
      return session ? {
        userId: session.userId,
        sessionId: session.sessionId,
        expiresAt: session.expiresAt,
      } : null
    },
    async verifyMutation(request: FastifyRequest, actor) {
      if (!actor.sessionId || headerString(request.headers.origin) !== publicOrigin) return false
      const csrfToken = headerString(request.headers['x-csrf-token'])
      return verifySessionCsrfToken(pool, actor.sessionId, csrfToken)
    },
  }
}

function normalizeOrigin(value: string, secure: boolean): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('PUBLIC_ORIGIN must be an absolute URL origin.')
  }
  if (parsed.origin !== value || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('PUBLIC_ORIGIN must contain only scheme, host, and optional port.')
  }
  if (secure && parsed.protocol !== 'https:') throw new Error('Secure session cookies require an HTTPS PUBLIC_ORIGIN.')
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('PUBLIC_ORIGIN must use HTTP or HTTPS.')
  return parsed.origin
}

function headerString(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}
