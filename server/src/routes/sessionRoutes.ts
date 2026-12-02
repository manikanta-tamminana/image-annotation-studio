import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AuthenticatedActor } from './annotationRoutes.js'
import {
  buildClearedCsrfCookie,
  buildClearedSessionCookie,
  getSessionProfile,
  revokeSession,
  type SessionProfile,
} from '../auth/sessionService.js'
import type { CookieSessionAdapter } from '../auth/cookieSessionAdapter.js'

export type SessionRouteDependencies = {
  authenticate: (request: FastifyRequest) => Promise<AuthenticatedActor | null>
  verifyMutation: (request: FastifyRequest, actor: AuthenticatedActor) => Promise<boolean>
  secureCookie: boolean
  service: {
    getProfile: (userId: string) => Promise<SessionProfile | null>
    revoke: (actor: AuthenticatedActor) => Promise<void>
  }
}

export function createPostgresSessionRoutes(
  pool: Pool,
  adapter: CookieSessionAdapter,
  secureCookie: boolean,
): SessionRouteDependencies {
  return {
    ...adapter,
    secureCookie,
    service: {
      getProfile: (userId) => getSessionProfile(pool, userId),
      async revoke(actor) {
        if (!actor.sessionId) throw new Error('Authenticated session ID is missing.')
        await revokeSession(pool, actor.sessionId, actor.userId)
      },
    },
  }
}

export function registerSessionRoutes(app: FastifyInstance, dependencies: SessionRouteDependencies): void {
  app.get('/api/v1/session', async (request, reply) => {
    const actor = await dependencies.authenticate(request)
    if (!actor) return sendProblem(reply, request.id, 401, 'UNAUTHENTICATED', 'Authentication required.')

    const profile = await dependencies.service.getProfile(actor.userId)
    if (!profile) return sendProblem(reply, request.id, 404, 'NOT_FOUND', 'Session user was not found.')
    return { ...profile, expiresAt: actor.expiresAt ?? null }
  })

  app.post('/api/v1/session/logout', async (request, reply) => {
    const actor = await dependencies.authenticate(request)
    if (!actor) return sendProblem(reply, request.id, 401, 'UNAUTHENTICATED', 'Authentication required.')
    if (!actor.sessionId) return sendProblem(reply, request.id, 401, 'UNAUTHENTICATED', 'Session is invalid.')
    if (!await dependencies.verifyMutation(request, actor)) {
      return sendProblem(reply, request.id, 403, 'CSRF_INVALID', 'The request origin or CSRF token is invalid.')
    }

    await dependencies.service.revoke(actor)
    return reply.header('set-cookie', [
      buildClearedSessionCookie(dependencies.secureCookie),
      buildClearedCsrfCookie(dependencies.secureCookie),
    ]).code(204).send()
  })
}

function sendProblem(
  reply: FastifyReply,
  requestId: string,
  status: 401 | 403 | 404,
  code: 'UNAUTHENTICATED' | 'CSRF_INVALID' | 'NOT_FOUND',
  detail: string,
) {
  return reply.code(status).type('application/problem+json').send({
    type: 'about:blank',
    title: code === 'UNAUTHENTICATED' ? 'Authentication required' : code === 'NOT_FOUND' ? 'Not found' : 'Forbidden',
    status,
    code,
    detail,
    requestId,
  })
}
