import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  AnnotationServiceError,
  type AnnotationSnapshot,
  type ReplaceAnnotationsInput,
} from '../domain/annotationService.js'
import { AnnotationValidationError } from '../domain/annotationValidation.js'

export type AuthenticatedActor = { userId: string; sessionId?: string; expiresAt?: string }

export type AnnotationRouteDependencies = {
  /** Must resolve identity from a trusted session/token and enforce cookie CSRF policy. */
  authenticate: (request: FastifyRequest) => Promise<AuthenticatedActor | null>
  /** Must verify same-origin policy and a session-bound CSRF token for every mutation. */
  verifyMutation: (request: FastifyRequest, actor: AuthenticatedActor) => Promise<boolean>
  service: {
    get: (actor: AuthenticatedActor, imageId: string) => Promise<AnnotationSnapshot>
    replace: (input: ReplaceAnnotationsInput) => Promise<AnnotationSnapshot>
  }
}

export function registerAnnotationRoutes(
  app: FastifyInstance,
  dependencies: AnnotationRouteDependencies,
): void {
  app.get<{ Params: { imageId: string } }>(
    '/api/v1/images/:imageId/annotations',
    async (request, reply) => {
      const actor = await dependencies.authenticate(request)
      if (!actor) return problem(reply, request.id, 401, 'UNAUTHENTICATED', 'Authentication required.')

      try {
        return await dependencies.service.get(actor, request.params.imageId)
      } catch (error) {
        return handleServiceError(error, reply, request.id)
      }
    },
  )

  app.put<{ Params: { imageId: string }; Body: unknown }>(
    '/api/v1/images/:imageId/annotations',
    async (request, reply) => {
      const actor = await dependencies.authenticate(request)
      if (!actor) return problem(reply, request.id, 401, 'UNAUTHENTICATED', 'Authentication required.')
      if (!await dependencies.verifyMutation(request, actor)) {
        return problem(reply, request.id, 403, 'CSRF_INVALID', 'The request origin or CSRF token is invalid.')
      }

      const body = request.body
      if (!isRecord(body)) {
        return validationProblem(reply, request.id, new AnnotationValidationError(
          'Request body must be an object.',
          'body',
        ))
      }

      try {
        return await dependencies.service.replace({
          userId: actor.userId,
          imageId: request.params.imageId,
          expectedRevision: body.expectedRevision as number,
          sourceSha256: body.sourceSha256,
          annotations: body.annotations,
        })
      } catch (error) {
        return handleServiceError(error, reply, request.id)
      }
    },
  )
}

function handleServiceError(error: unknown, reply: FastifyReply, requestId: string) {
  if (error instanceof AnnotationServiceError) {
    const currentRevision = error.currentRevision === undefined ? {} : { currentRevision: error.currentRevision }
    return reply.code(error.status).type('application/problem+json').send({
      type: 'about:blank',
      title: titleForCode(error.code),
      status: error.status,
      code: error.code,
      detail: error.message,
      requestId,
      ...currentRevision,
    })
  }
  if (error instanceof AnnotationValidationError) return validationProblem(reply, requestId, error)
  throw error
}

function validationProblem(
  reply: FastifyReply,
  requestId: string,
  error: AnnotationValidationError,
) {
  return reply.code(422).type('application/problem+json').send({
    type: 'about:blank',
    title: 'Validation failed',
    status: 422,
    code: error.code,
    detail: error.message,
    requestId,
    errors: [{ path: error.path, message: error.message }],
  })
}

function problem(
  reply: FastifyReply,
  requestId: string,
  status: 401 | 403,
  code: 'UNAUTHENTICATED' | 'CSRF_INVALID',
  detail: string,
) {
  return reply.code(status).type('application/problem+json').send({
    type: 'about:blank',
    title: code === 'UNAUTHENTICATED' ? 'Authentication required' : 'Forbidden',
    status,
    code,
    detail,
    requestId,
  })
}

function titleForCode(code: AnnotationServiceError['code']): string {
  switch (code) {
    case 'FORBIDDEN': return 'Forbidden'
    case 'NOT_FOUND': return 'Not found'
    case 'REVISION_CONFLICT': return 'Revision conflict'
    case 'SOURCE_IMAGE_MISMATCH': return 'Source image mismatch'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
