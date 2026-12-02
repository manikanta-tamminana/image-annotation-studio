import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AnnotationRouteDependencies, AuthenticatedActor } from './annotationRoutes.js'
import { AnnotationValidationError } from '../domain/annotationValidation.js'
import {
  createClass as createClassService,
  createDataset as createDatasetService,
  createProject as createProjectService,
  createWorkspace as createWorkspaceService,
  listClasses as listClassesService,
  listDatasets as listDatasetsService,
  listProjects as listProjectsService,
  listWorkspaces as listWorkspacesService,
  ResourceServiceError,
} from '../domain/resourceService.js'
import type { CookieSessionAdapter } from '../auth/cookieSessionAdapter.js'
import { parseListOptions, type ListOptions } from '../domain/pagination.js'

export type ResourceRouteDependencies = Pick<AnnotationRouteDependencies, 'authenticate' | 'verifyMutation'> & {
  service: {
    listWorkspaces: (actor: AuthenticatedActor, options: ListOptions) => Promise<unknown>
    createWorkspace: (actor: AuthenticatedActor, body: Record<string, unknown>) => Promise<unknown>
    listProjects: (actor: AuthenticatedActor, workspaceId: string, options: ListOptions) => Promise<unknown>
    createProject: (actor: AuthenticatedActor, workspaceId: string, body: Record<string, unknown>) => Promise<unknown>
    listDatasets: (actor: AuthenticatedActor, projectId: string, options: ListOptions) => Promise<unknown>
    createDataset: (actor: AuthenticatedActor, projectId: string, body: Record<string, unknown>) => Promise<unknown>
    listClasses: (actor: AuthenticatedActor, projectId: string, options: ListOptions) => Promise<unknown>
    createClass: (actor: AuthenticatedActor, projectId: string, body: Record<string, unknown>) => Promise<unknown>
  }
}

export function createPostgresResourceRoutes(pool: Pool, adapter: CookieSessionAdapter): ResourceRouteDependencies {
  return {
    ...adapter,
    service: {
      listWorkspaces: (actor, options) => listWorkspacesService(pool, actor, options),
      createWorkspace: (actor, body) => createWorkspaceService(pool, actor, body.name),
      listProjects: (actor, workspaceId, options) => listProjectsService(pool, actor, workspaceId, options),
      createProject: (actor, workspaceId, body) => createProjectService(pool, actor, workspaceId, { name: body.name, description: body.description }),
      listDatasets: (actor, projectId, options) => listDatasetsService(pool, actor, projectId, options),
      createDataset: (actor, projectId, body) => createDatasetService(pool, actor, projectId, body.name),
      listClasses: (actor, projectId, options) => listClassesService(pool, actor, projectId, options),
      createClass: (actor, projectId, body) => createClassService(pool, actor, projectId, { name: body.name, color: body.color }),
    },
  }
}

export function registerResourceRoutes(app: FastifyInstance, dependencies: ResourceRouteDependencies): void {
  app.get('/api/v1/workspaces', async (request, reply) => {
    const actor = await authenticate(request, reply, dependencies)
    if (!actor) return
    try { return await dependencies.service.listWorkspaces(actor, parseListOptions(request.query)) } catch (error) { return handle(error, reply, request.id) }
  })
  app.post<{ Body: unknown }>('/api/v1/workspaces', async (request, reply) => {
    const actor = await mutate(request, reply, dependencies)
    if (!actor) return
    const body = bodyRecord(request.body)
    if (!body) return validation(reply, request.id, 'body', 'Request body must be an object.')
    try { return reply.code(201).send(await dependencies.service.createWorkspace(actor, body)) } catch (error) { return handle(error, reply, request.id) }
  })

  app.get<{ Params: { workspaceId: string } }>('/api/v1/workspaces/:workspaceId/projects', async (request, reply) => {
    const actor = await authenticate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.workspaceId)) return validation(reply, request.id, 'workspaceId', 'Workspace ID is invalid.')
    try { return await dependencies.service.listProjects(actor, request.params.workspaceId, parseListOptions(request.query)) } catch (error) { return handle(error, reply, request.id) }
  })
  app.post<{ Params: { workspaceId: string }; Body: unknown }>('/api/v1/workspaces/:workspaceId/projects', async (request, reply) => {
    const actor = await mutate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.workspaceId)) return validation(reply, request.id, 'workspaceId', 'Workspace ID is invalid.')
    const body = bodyRecord(request.body)
    if (!body) return validation(reply, request.id, 'body', 'Request body must be an object.')
    try { return reply.code(201).send(await dependencies.service.createProject(actor, request.params.workspaceId, body)) } catch (error) { return handle(error, reply, request.id) }
  })

  app.get<{ Params: { projectId: string } }>('/api/v1/projects/:projectId/datasets', async (request, reply) => {
    const actor = await authenticate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.projectId)) return validation(reply, request.id, 'projectId', 'Project ID is invalid.')
    try { return await dependencies.service.listDatasets(actor, request.params.projectId, parseListOptions(request.query)) } catch (error) { return handle(error, reply, request.id) }
  })
  app.post<{ Params: { projectId: string }; Body: unknown }>('/api/v1/projects/:projectId/datasets', async (request, reply) => {
    const actor = await mutate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.projectId)) return validation(reply, request.id, 'projectId', 'Project ID is invalid.')
    const body = bodyRecord(request.body)
    if (!body) return validation(reply, request.id, 'body', 'Request body must be an object.')
    try { return reply.code(201).send(await dependencies.service.createDataset(actor, request.params.projectId, body)) } catch (error) { return handle(error, reply, request.id) }
  })

  app.get<{ Params: { projectId: string } }>('/api/v1/projects/:projectId/classes', async (request, reply) => {
    const actor = await authenticate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.projectId)) return validation(reply, request.id, 'projectId', 'Project ID is invalid.')
    try { return await dependencies.service.listClasses(actor, request.params.projectId, parseListOptions(request.query)) } catch (error) { return handle(error, reply, request.id) }
  })
  app.post<{ Params: { projectId: string }; Body: unknown }>('/api/v1/projects/:projectId/classes', async (request, reply) => {
    const actor = await mutate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.projectId)) return validation(reply, request.id, 'projectId', 'Project ID is invalid.')
    const body = bodyRecord(request.body)
    if (!body) return validation(reply, request.id, 'body', 'Request body must be an object.')
    try { return reply.code(201).send(await dependencies.service.createClass(actor, request.params.projectId, body)) } catch (error) { return handle(error, reply, request.id) }
  })
}

async function authenticate(request: FastifyRequest, reply: FastifyReply, dependencies: ResourceRouteDependencies): Promise<AuthenticatedActor | null> {
  const actor = await dependencies.authenticate(request)
  if (!actor) problem(reply, request.id, 401, 'UNAUTHENTICATED', 'Authentication required.')
  return actor
}

async function mutate(request: FastifyRequest, reply: FastifyReply, dependencies: ResourceRouteDependencies): Promise<AuthenticatedActor | null> {
  const actor = await authenticate(request, reply, dependencies)
  if (!actor) return null
  if (!await dependencies.verifyMutation(request, actor)) {
    problem(reply, request.id, 403, 'CSRF_INVALID', 'The request origin or CSRF token is invalid.')
    return null
  }
  return actor
}

function handle(error: unknown, reply: FastifyReply, requestId: string) {
  if (error instanceof ResourceServiceError) {
    return reply.code(error.status).type('application/problem+json').send({
      type: 'about:blank', title: error.code === 'NOT_FOUND' ? 'Not found' : error.code === 'DUPLICATE_NAME' ? 'Name already exists' : 'Forbidden',
      status: error.status, code: error.code, detail: error.message, requestId,
    })
  }
  if (error instanceof AnnotationValidationError) return validation(reply, requestId, error.path, error.message)
  if (isPgUniqueViolation(error)) {
    return reply.code(409).type('application/problem+json').send({
      type: 'about:blank', title: 'Name already exists', status: 409, code: 'DUPLICATE_NAME',
      detail: 'A resource with this name already exists in this scope.', requestId,
    })
  }
  throw error
}

function validation(reply: FastifyReply, requestId: string, path: string, message: string) {
  return reply.code(422).type('application/problem+json').send({
    type: 'about:blank', title: 'Validation failed', status: 422, code: 'VALIDATION_ERROR',
    detail: message, requestId, errors: [{ path, message }],
  })
}

function problem(reply: FastifyReply, requestId: string, status: 401 | 403, code: 'UNAUTHENTICATED' | 'CSRF_INVALID', detail: string) {
  return reply.code(status).type('application/problem+json').send({
    type: 'about:blank', title: status === 401 ? 'Authentication required' : 'Forbidden', status, code, detail, requestId,
  })
}

function isPgUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505'
}

function isUuid(value: string): boolean { return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) }
function bodyRecord(value: unknown): Record<string, unknown> | null { return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null }
