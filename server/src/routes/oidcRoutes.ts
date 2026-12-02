import { timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import {
  buildCsrfCookie,
  buildSessionCookie,
  createSession,
} from '../auth/sessionService.js'
import {
  buildClearedOidcFlowCookie,
  buildOidcFlowCookie,
  readOidcFlowCookie,
  sealOidcTransaction,
  unsealOidcTransaction,
} from '../auth/oidcStateCookie.js'
import { resolveVerifiedIdentity } from '../auth/identityService.js'
import { createOidcLoginTransaction, type OidcProvider } from '../auth/openIdProvider.js'

export type OidcRouteDependencies = {
  pool: Pool
  provider: OidcProvider
  publicOrigin: string
  redirectUri: string
  stateEncryptionKey: string
  secureCookies: boolean
}

export function registerOidcRoutes(app: FastifyInstance, dependencies: OidcRouteDependencies): void {
  app.get('/api/v1/auth/login', async (_request, reply) => {
    const transaction = createOidcLoginTransaction()
    try {
      const authorizationUrl = await dependencies.provider.createAuthorizationUrl(transaction)
      const stateCookie = sealOidcTransaction(transaction, dependencies.stateEncryptionKey)
      return reply
        .header('set-cookie', buildOidcFlowCookie(stateCookie, dependencies.secureCookies))
        .redirect(authorizationUrl.href)
    } catch {
      return sendProblem(reply, _request.id, 503, 'AUTH_PROVIDER_UNAVAILABLE', 'Sign-in is temporarily unavailable.')
    }
  })

  app.get('/api/v1/auth/callback', async (request, reply) => {
    const failureCookie = buildClearedOidcFlowCookie(dependencies.secureCookies)
    const transactionCookie = readOidcFlowCookie(headerString(request.headers.cookie), dependencies.secureCookies)
    const transaction = transactionCookie
      ? unsealOidcTransaction(transactionCookie, dependencies.stateEncryptionKey)
      : null
    const callbackUrl = createCallbackUrl(request, dependencies)
    const states = callbackUrl?.searchParams.getAll('state') ?? []
    if (!transaction || !callbackUrl || states.length !== 1 || !constantTimeEqual(states[0] ?? '', transaction.state)) {
      return sendProblem(
        reply.header('set-cookie', failureCookie),
        request.id,
        400,
        'AUTH_CALLBACK_INVALID',
        'The sign-in response is invalid or expired. Start again.',
      )
    }

    try {
      const identity = await dependencies.provider.verifyAuthorizationResponse(callbackUrl, transaction)
      const user = await resolveVerifiedIdentity(dependencies.pool, identity)
      const session = await createSession(dependencies.pool, user.userId)
      return reply
        .header('set-cookie', [
          buildSessionCookie(session.sessionToken, { secure: dependencies.secureCookies }),
          buildCsrfCookie(session.csrfToken, { secure: dependencies.secureCookies }),
          failureCookie,
        ])
        .redirect(`${dependencies.publicOrigin}/`, 303)
    } catch (error) {
      // Avoid logging authorization codes, callback query values, claims, or provider response bodies.
      request.log.warn({ errorName: error instanceof Error ? error.name : 'unknown' }, 'OIDC callback rejected')
      return sendProblem(
        reply.header('set-cookie', failureCookie),
        request.id,
        401,
        'AUTH_CALLBACK_FAILED',
        'Sign-in could not be completed. Start again.',
      )
    }
  })
}

function createCallbackUrl(request: FastifyRequest, dependencies: OidcRouteDependencies): URL | null {
  const configuredRedirect = new URL(dependencies.redirectUri)
  const requestUrl = new URL(request.url, dependencies.publicOrigin)
  if (requestUrl.origin !== dependencies.publicOrigin || requestUrl.pathname !== configuredRedirect.pathname) return null
  const callbackUrl = new URL(dependencies.redirectUri)
  callbackUrl.search = requestUrl.search
  return callbackUrl
}

function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left)
  const rightBytes = Buffer.from(right)
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes)
}

function headerString(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function sendProblem(
  reply: FastifyReply,
  requestId: string,
  status: 400 | 401 | 503,
  code: 'AUTH_CALLBACK_INVALID' | 'AUTH_CALLBACK_FAILED' | 'AUTH_PROVIDER_UNAVAILABLE',
  detail: string,
) {
  return reply.code(status).type('application/problem+json').send({
    type: 'about:blank',
    title: status === 503 ? 'Sign-in unavailable' : status === 401 ? 'Sign-in failed' : 'Invalid sign-in response',
    status,
    code,
    detail,
    requestId,
  })
}
