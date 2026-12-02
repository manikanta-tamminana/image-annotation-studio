import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { AnnotationRouteDependencies, AuthenticatedActor } from './annotationRoutes.js'
import { AnnotationValidationError } from '../domain/annotationValidation.js'
import {
  createClass as createClassService,
  createDataset as createDatasetService,
  createProject as createProjectService,
  createWorkspace as createWorkspaceService,
  updateProject as updateProjectService,
  updateDataset as updateDatasetService,
  updateClass as updateClassService,
  updateWorkspace as updateWorkspaceService,
  listWorkspaceMembers as listWorkspaceMembersService,
  addWorkspaceMember as addWorkspaceMemberService,
  updateWorkspaceMemberRole as updateWorkspaceMemberRoleService,
  removeWorkspaceMember as removeWorkspaceMemberService,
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
    updateWorkspace: (actor: AuthenticatedActor, workspaceId: string, body: Record<string, unknown>) => Promise<unknown>
    listWorkspaceMembers: (actor: AuthenticatedActor, workspaceId: string) => Promise<unknown>
    addWorkspaceMember: (actor: AuthenticatedActor, workspaceId: string, body: Record<string, unknown>) => Promise<unknown>
    updateWorkspaceMemberRole: (actor: AuthenticatedActor, workspaceId: string, userId: string, body: Record<string, unknown>) => Promise<unknown>
    removeWorkspaceMember: (actor: AuthenticatedActor, workspaceId: string, userId: string) => Promise<void>
    listProjects: (actor: AuthenticatedActor, workspaceId: string, options: ListOptions) => Promise<unknown>
    createProject: (actor: AuthenticatedActor, workspaceId: string, body: Record<string, unknown>) => Promise<unknown>
    listDatasets: (actor: AuthenticatedActor, projectId: string, options: ListOptions) => Promise<unknown>
    createDataset: (actor: AuthenticatedActor, projectId: string, body: Record<string, unknown>) => Promise<unknown>
    listClasses: (actor: AuthenticatedActor, projectId: string, options: ListOptions) => Promise<unknown>
    createClass: (actor: AuthenticatedActor, projectId: string, body: Record<string, unknown>) => Promise<unknown>
    updateProject: (actor: AuthenticatedActor, projectId: string, body: Record<string, unknown>) => Promise<unknown>
    updateDataset: (actor: AuthenticatedActor, datasetId: string, body: Record<string, unknown>) => Promise<unknown>
    updateClass: (actor: AuthenticatedActor, classId: string, body: Record<string, unknown>) => Promise<unknown>
  }
}

export function createPostgresResourceRoutes(pool: Pool, adapter: CookieSessionAdapter): ResourceRouteDependencies {
  return {
    ...adapter,
    service: {
      listWorkspaces: (actor, options) => listWorkspacesService(pool, actor, options),
      createWorkspace: (actor, body) => createWorkspaceService(pool, actor, body.name),
      updateWorkspace: (actor, workspaceId, body) => updateWorkspaceService(pool, actor, workspaceId, body.name),
      listWorkspaceMembers: (actor, workspaceId) => listWorkspaceMembersService(pool, actor, workspaceId),
      addWorkspaceMember: (actor, workspaceId, body) => addWorkspaceMemberService(pool, actor, workspaceId, body.userId, body.role),
      updateWorkspaceMemberRole: (actor, workspaceId, userId, body) => updateWorkspaceMemberRoleService(pool, actor, workspaceId, userId, body.role),
      removeWorkspaceMember: (actor, workspaceId, userId) => removeWorkspaceMemberService(pool, actor, workspaceId, userId),
      listProjects: (actor, workspaceId, options) => listProjectsService(pool, actor, workspaceId, options),
      createProject: (actor, workspaceId, body) => createProjectService(pool, actor, workspaceId, { name: body.name, description: body.description }),
      listDatasets: (actor, projectId, options) => listDatasetsService(pool, actor, projectId, options),
      createDataset: (actor, projectId, body) => createDatasetService(pool, actor, projectId, body.name),
      listClasses: (actor, projectId, options) => listClassesService(pool, actor, projectId, options),
      createClass: (actor, projectId, body) => createClassService(pool, actor, projectId, { name: body.name, color: body.color }),
      updateProject: (actor, projectId, body) => updateProjectService(pool, actor, projectId, body),
      updateDataset: (actor, datasetId, body) => updateDatasetService(pool, actor, datasetId, body.name),
      updateClass: (actor, classId, body) => updateClassService(pool, actor, classId, { name: body.name, color: body.color }),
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
  app.patch<{ Params: { workspaceId: string }; Body: unknown }>('/api/v1/workspaces/:workspaceId', async (request, reply) => {
    const actor = await mutate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.workspaceId)) return validation(reply, request.id, 'workspaceId', 'Workspace ID is invalid.')
    const body = bodyRecord(request.body)
    if (!body || !('name' in body) || !hasOnlyKeys(body, ['name'])) return validation(reply, request.id, 'body', 'Provide only a name to update a workspace.')
    try { return await dependencies.service.updateWorkspace(actor, request.params.workspaceId, body) } catch (error) { return handle(error, reply, request.id) }
  })
  app.get<{ Params: { workspaceId: string } }>('/api/v1/workspaces/:workspaceId/members', async (request, reply) => {
    const actor = await authenticate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.workspaceId)) return validation(reply, request.id, 'workspaceId', 'Workspace ID is invalid.')
    try { return await dependencies.service.listWorkspaceMembers(actor, request.params.workspaceId) } catch (error) { return handle(error, reply, request.id) }
  })
  app.post<{ Params: { workspaceId: string }; Body: unknown }>('/api/v1/workspaces/:workspaceId/members', async (request, reply) => {
    const actor = await mutate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.workspaceId)) return validation(reply, request.id, 'workspaceId', 'Workspace ID is invalid.')
    const body = bodyRecord(request.body)
    if (!body || !hasOnlyKeys(body, ['userId', 'role']) || !('userId' in body) || !('role' in body)) return validation(reply, request.id, 'body', 'Provide only userId and role.')
    try { return reply.code(201).send(await dependencies.service.addWorkspaceMember(actor, request.params.workspaceId, body)) } catch (error) { return handle(error, reply, request.id) }
  })
  app.patch<{ Params: { workspaceId: string; userId: string }; Body: unknown }>('/api/v1/workspaces/:workspaceId/members/:userId', async (request, reply) => {
    const actor = await mutate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.workspaceId) || !isUuid(request.params.userId)) return validation(reply, request.id, 'memberId', 'Workspace and member IDs must be UUIDs.')
    const body = bodyRecord(request.body)
    if (!body || !hasOnlyKeys(body, ['role']) || !('role' in body)) return validation(reply, request.id, 'body', 'Provide only a role.')
    try { return await dependencies.service.updateWorkspaceMemberRole(actor, request.params.workspaceId, request.params.userId, body) } catch (error) { return handle(error, reply, request.id) }
  })
  app.delete<{ Params: { workspaceId: string; userId: string } }>('/api/v1/workspaces/:workspaceId/members/:userId', async (request, reply) => {
    const actor = await mutate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.workspaceId) || !isUuid(request.params.userId)) return validation(reply, request.id, 'memberId', 'Workspace and member IDs must be UUIDs.')
    try { await dependencies.service.removeWorkspaceMember(actor, request.params.workspaceId, request.params.userId); return reply.code(204).send() } catch (error) { return handle(error, reply, request.id) }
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

  app.patch<{ Params: { projectId: string }; Body: unknown }>('/api/v1/projects/:projectId', async (request, reply) => {
    const actor = await mutate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.projectId)) return validation(reply, request.id, 'projectId', 'Project ID is invalid.')
    const body = bodyRecord(request.body)
    if (!body || !hasOnlyKeys(body, ['name', 'description']) || Object.keys(body).length === 0) return validation(reply, request.id, 'body', 'Provide only name and/or description to update a project.')
    try { return await dependencies.service.updateProject(actor, request.params.projectId, body) } catch (error) { return handle(error, reply, request.id) }
  })
  app.patch<{ Params: { datasetId: string }; Body: unknown }>('/api/v1/datasets/:datasetId', async (request, reply) => {
    const actor = await mutate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.datasetId)) return validation(reply, request.id, 'datasetId', 'Dataset ID is invalid.')
    const body = bodyRecord(request.body)
    if (!body || !('name' in body) || !hasOnlyKeys(body, ['name'])) return validation(reply, request.id, 'body', 'Provide only a name to update a dataset.')
    try { return await dependencies.service.updateDataset(actor, request.params.datasetId, body) } catch (error) { return handle(error, reply, request.id) }
  })
  app.patch<{ Params: { classId: string }; Body: unknown }>('/api/v1/classes/:classId', async (request, reply) => {
    const actor = await mutate(request, reply, dependencies)
    if (!actor) return
    if (!isUuid(request.params.classId)) return validation(reply, request.id, 'classId', 'Class ID is invalid.')
    const body = bodyRecord(request.body)
    if (!body || !hasOnlyKeys(body, ['name', 'color']) || Object.keys(body).length === 0) return validation(reply, request.id, 'body', 'Provide only name and/or color to update a class.')
    try { return await dependencies.service.updateClass(actor, request.params.classId, body) } catch (error) { return handle(error, reply, request.id) }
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
function hasOnlyKeys(value: Record<string, unknown>, allowed: string[]): boolean { return Object.keys(value).every((key) => allowed.includes(key)) }
