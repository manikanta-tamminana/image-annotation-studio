import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify'
import type { DatabaseHealth } from './database/connection.js'
import { registerAnnotationRoutes, type AnnotationRouteDependencies } from './routes/annotationRoutes.js'
import { registerSessionRoutes, type SessionRouteDependencies } from './routes/sessionRoutes.js'
import { registerOidcRoutes, type OidcRouteDependencies } from './routes/oidcRoutes.js'
import { registerResourceRoutes, type ResourceRouteDependencies } from './routes/resourceRoutes.js'
import { registerImageRoutes, type ImageRouteDependencies } from './routes/imageRoutes.js'

type AppOptions = {
  database: DatabaseHealth | null
  /** Business routes are mounted only when a trusted authentication adapter is supplied. */
  annotationRoutes?: AnnotationRouteDependencies
  /** Session routes are mounted only when a trusted cookie/session adapter is supplied. */
  sessionRoutes?: SessionRouteDependencies
  /** OIDC routes are mounted only when fully validated provider configuration is present. */
  oidcRoutes?: OidcRouteDependencies
  /** Workspace/project/dataset/class routes require an authenticated session. */
  resourceRoutes?: ResourceRouteDependencies
  /** Trusted raw-image upload and private content routes. */
  imageRoutes?: ImageRouteDependencies
  logger?: boolean
}

type ApiProblem = {
  type: 'about:blank'
  title: string
  status: number
  code: string
  detail: string
  requestId: string
}

export function buildApp(options: AppOptions): FastifyInstance {
  const app = Fastify({
    logger: options.logger === false ? false : {
      level: 'info',
      redact: ['req.headers.authorization', 'req.headers.cookie', 'req.url'],
    },
    trustProxy: false,
    bodyLimit: 1_048_576,
    routerOptions: { maxParamLength: 200 },
  })

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff')
    reply.header('x-frame-options', 'DENY')
    reply.header('referrer-policy', 'no-referrer')
    reply.header('cache-control', 'no-store')
    return payload
  })

  app.get('/api/v1/health/live', async () => ({ status: 'ok' }))

  app.get('/api/v1/health/ready', async (request, reply) => {
    if (!options.database) {
      return sendProblem(reply, request.id, 503, 'DEPENDENCY_UNAVAILABLE', 'Service unavailable', 'Database is not configured.')
    }

    try {
      await options.database.check()
      return { status: 'ready' }
    } catch (error) {
      request.log.error({ err: error }, 'Readiness check failed')
      return sendProblem(reply, request.id, 503, 'DEPENDENCY_UNAVAILABLE', 'Service unavailable', 'A required service is unavailable.')
    }
  })

  app.setNotFoundHandler((request, reply) => sendProblem(
    reply,
    request.id,
    404,
    'NOT_FOUND',
    'Not found',
    'The requested endpoint does not exist.',
  ))

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, 'Request failed')
    const status = clientErrorStatus(error) ?? 500
    return sendProblem(
      reply,
      request.id,
      status,
      status === 500 ? 'INTERNAL_ERROR' : 'INVALID_REQUEST',
      status === 500 ? 'Internal server error' : 'Invalid request',
      'The request could not be completed.',
    )
  })

  if (options.database) {
    app.addHook('onClose', async () => options.database?.close())
  }

  if (options.annotationRoutes) registerAnnotationRoutes(app, options.annotationRoutes)
  if (options.sessionRoutes) registerSessionRoutes(app, options.sessionRoutes)
  if (options.oidcRoutes) registerOidcRoutes(app, options.oidcRoutes)
  if (options.resourceRoutes) registerResourceRoutes(app, options.resourceRoutes)
  if (options.imageRoutes) registerImageRoutes(app, options.imageRoutes)

  return app
}

function sendProblem(
  reply: FastifyReply,
  requestId: string,
  status: number,
  code: string,
  title: string,
  detail: string,
) {
  const problem: ApiProblem = {
    type: 'about:blank',
    title,
    status,
    code,
    detail,
    requestId,
  }
  return reply.code(status).type('application/problem+json').send(problem)
}

function clientErrorStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return null
  const status = error.statusCode
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null
}
