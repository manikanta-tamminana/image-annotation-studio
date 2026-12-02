import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app.js'
import type { AuthenticatedActor } from './annotationRoutes.js'
import type { ResourceRouteDependencies } from './resourceRoutes.js'
import { ResourceServiceError } from '../domain/resourceService.js'

const actor: AuthenticatedActor = { userId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479', sessionId: '77f1b4a0-7ad7-4e67-8b4a-474d3bfc9f01' }
const workspaceId = 'f47ac10b-58cc-4372-a567-0e02b2c3d480'
const projectId = 'f47ac10b-58cc-4372-a567-0e02b2c3d481'
const created = { id: workspaceId, name: 'Research', role: 'owner' }

function createRoutes(overrides: Partial<ResourceRouteDependencies> = {}) {
  const dependencies: ResourceRouteDependencies = {
    authenticate: vi.fn(async () => actor),
    verifyMutation: vi.fn(async () => true),
    service: {
      listWorkspaces: vi.fn(async () => ({ data: [created], page: { nextCursor: null } })),
      createWorkspace: vi.fn(async () => created),
      updateWorkspace: vi.fn(async () => ({ ...created, name: 'Updated workspace' })),
      listWorkspaceMembers: vi.fn(async () => []),
      addWorkspaceMember: vi.fn(async () => ({ userId: projectId, displayName: 'Member', role: 'reviewer', joinedAt: '2026-12-02T00:00:00.000Z' })),
      updateWorkspaceMemberRole: vi.fn(async () => ({ userId: projectId, displayName: 'Member', role: 'annotator', joinedAt: '2026-12-02T00:00:00.000Z' })),
      removeWorkspaceMember: vi.fn(async () => undefined),
      listProjects: vi.fn(async () => ({ data: [], page: { nextCursor: null } })),
      createProject: vi.fn(async () => ({ id: projectId, workspaceId, name: 'Dataset study', description: '' })),
      listDatasets: vi.fn(async () => ({ data: [], page: { nextCursor: null } })),
      createDataset: vi.fn(async () => ({ id: projectId, projectId, name: 'Batch 1' })),
      listClasses: vi.fn(async () => ({ data: [], page: { nextCursor: null } })),
      createClass: vi.fn(async () => ({ id: projectId, projectId, name: 'Defect', color: '#277ca8' })),
      updateProject: vi.fn(async () => ({ id: projectId, workspaceId, name: 'Updated', description: '' })),
      updateDataset: vi.fn(async () => ({ id: projectId, projectId, name: 'Updated batch' })),
      updateClass: vi.fn(async () => ({ id: projectId, projectId, name: 'Updated defect', color: '#277ca8' })),
    },
    ...overrides,
  }
  const app = buildApp({ database: null, logger: false, resourceRoutes: dependencies })
  return { app, dependencies }
}

afterEach(() => vi.restoreAllMocks())

describe('resource routes', () => {
  it('requires an authenticated actor before listing workspaces', async () => {
    const { app, dependencies } = createRoutes({ authenticate: vi.fn(async () => null) })
    const response = await app.inject({ method: 'GET', url: '/api/v1/workspaces' })
    expect(response.statusCode).toBe(401)
    expect(dependencies.service.listWorkspaces).not.toHaveBeenCalled()
    await app.close()
  })

  it('lists only the service-scoped workspaces for the authenticated actor', async () => {
    const { app, dependencies } = createRoutes()
    const response = await app.inject({ method: 'GET', url: '/api/v1/workspaces' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ data: [created], page: { nextCursor: null } })
    expect(dependencies.service.listWorkspaces).toHaveBeenCalledWith(actor, { limit: 50, cursor: null })
    await app.close()
  })

  it('checks origin and CSRF before creating a workspace', async () => {
    const { app, dependencies } = createRoutes({ verifyMutation: vi.fn(async () => false) })
    const response = await app.inject({ method: 'POST', url: '/api/v1/workspaces', payload: { name: 'Research' } })
    expect(response.statusCode).toBe(403)
    expect(dependencies.service.createWorkspace).not.toHaveBeenCalled()
    await app.close()
  })

  it('validates resource IDs and returns created project responses', async () => {
    const { app, dependencies } = createRoutes()
    const invalid = await app.inject({ method: 'GET', url: '/api/v1/workspaces/not-a-uuid/projects' })
    expect(invalid.statusCode).toBe(422)
    const response = await app.inject({
      method: 'POST', url: `/api/v1/workspaces/${workspaceId}/projects`,
      payload: { name: 'Dataset study', description: '' },
    })
    expect(response.statusCode).toBe(201)
    expect(response.json()).toEqual({ id: projectId, workspaceId, name: 'Dataset study', description: '' })
    expect(dependencies.service.createProject).toHaveBeenCalledWith(actor, workspaceId, { name: 'Dataset study', description: '' })
    await app.close()
  })

  it('creates datasets and classes through project-scoped routes', async () => {
    const { app, dependencies } = createRoutes()
    const dataset = await app.inject({
      method: 'POST', url: `/api/v1/projects/${projectId}/datasets`, payload: { name: 'Batch 1' },
    })
    expect(dataset.statusCode).toBe(201)
    expect(dependencies.service.createDataset).toHaveBeenCalledWith(actor, projectId, { name: 'Batch 1' })
    const annotationClass = await app.inject({
      method: 'POST', url: `/api/v1/projects/${projectId}/classes`, payload: { name: 'Defect', color: '#277ca8' },
    })
    expect(annotationClass.statusCode).toBe(201)
    expect(annotationClass.json()).toMatchObject({ projectId, name: 'Defect', color: '#277ca8' })
    await app.close()
  })

  it('maps hidden out-of-scope resources to structured problems', async () => {
    const { app, dependencies } = createRoutes()
    dependencies.service.listProjects = vi.fn(async () => { throw new ResourceServiceError(404, 'NOT_FOUND', 'Workspace not found.') })
    const response = await app.inject({ method: 'GET', url: `/api/v1/workspaces/${workspaceId}/projects` })
    expect(response.statusCode).toBe(404)
    expect(response.json()).toMatchObject({ code: 'NOT_FOUND', status: 404 })
    await app.close()
  })

  it('applies bounded keyset-list options and rejects excessive page sizes', async () => {
    const { app, dependencies } = createRoutes()
    const response = await app.inject({ method: 'GET', url: '/api/v1/workspaces?limit=20' })
    expect(response.statusCode).toBe(200)
    expect(dependencies.service.listWorkspaces).toHaveBeenCalledWith(actor, { limit: 20, cursor: null })
    const invalid = await app.inject({ method: 'GET', url: '/api/v1/workspaces?limit=101' })
    expect(invalid.statusCode).toBe(422)
    await app.close()
  })

  it('maps duplicate-name database errors to a conflict problem', async () => {
    const { app, dependencies } = createRoutes()
    dependencies.service.createWorkspace = vi.fn(async () => { throw Object.assign(new Error('unique'), { code: '23505' }) })
    const response = await app.inject({ method: 'POST', url: '/api/v1/workspaces', payload: { name: 'Research' } })
    expect(response.statusCode).toBe(409)
    expect(response.json()).toMatchObject({ code: 'DUPLICATE_NAME', status: 409 })
    await app.close()
  })

  it('requires mutation protection for resource updates and validates target IDs', async () => {
    const { app, dependencies } = createRoutes({ verifyMutation: vi.fn(async () => false) })
    const denied = await app.inject({ method: 'PATCH', url: `/api/v1/projects/${projectId}`, payload: { name: 'Updated' } })
    expect(denied.statusCode).toBe(403)
    expect(dependencies.service.updateProject).not.toHaveBeenCalled()
    await app.close()

    const app2 = createRoutes().app
    const invalid = await app2.inject({ method: 'PATCH', url: '/api/v1/datasets/invalid', payload: { name: 'Updated' } })
    expect(invalid.statusCode).toBe(422)
    await app2.close()
  })

  it('routes project, dataset, and class updates to scoped services', async () => {
    const { app, dependencies } = createRoutes()
    const project = await app.inject({ method: 'PATCH', url: `/api/v1/projects/${projectId}`, payload: { name: 'Updated' } })
    const dataset = await app.inject({ method: 'PATCH', url: `/api/v1/datasets/${projectId}`, payload: { name: 'Updated batch' } })
    const annotationClass = await app.inject({ method: 'PATCH', url: `/api/v1/classes/${projectId}`, payload: { color: '#123456' } })
    expect(project.statusCode).toBe(200)
    expect(dataset.statusCode).toBe(200)
    expect(annotationClass.statusCode).toBe(200)
    expect(dependencies.service.updateProject).toHaveBeenCalledWith(actor, projectId, { name: 'Updated' })
    expect(dependencies.service.updateDataset).toHaveBeenCalledWith(actor, projectId, { name: 'Updated batch' })
    expect(dependencies.service.updateClass).toHaveBeenCalledWith(actor, projectId, { color: '#123456' })
    await app.close()
  })

  it('routes workspace rename through the protected workspace endpoint', async () => {
    const { app, dependencies } = createRoutes()
    const response = await app.inject({ method: 'PATCH', url: `/api/v1/workspaces/${workspaceId}`, payload: { name: 'Updated workspace' } })
    expect(response.statusCode).toBe(200)
    expect(dependencies.service.updateWorkspace).toHaveBeenCalledWith(actor, workspaceId, { name: 'Updated workspace' })
    await app.close()
  })

  it('routes workspace member listing and owner-guarded mutations', async () => {
    const { app, dependencies } = createRoutes()
    const list = await app.inject({ method: 'GET', url: `/api/v1/workspaces/${workspaceId}/members` })
    const add = await app.inject({ method: 'POST', url: `/api/v1/workspaces/${workspaceId}/members`, payload: { userId: projectId, role: 'reviewer' } })
    const update = await app.inject({ method: 'PATCH', url: `/api/v1/workspaces/${workspaceId}/members/${projectId}`, payload: { role: 'annotator' } })
    const remove = await app.inject({ method: 'DELETE', url: `/api/v1/workspaces/${workspaceId}/members/${projectId}` })
    expect(list.statusCode).toBe(200)
    expect(add.statusCode).toBe(201)
    expect(update.statusCode).toBe(200)
    expect(remove.statusCode).toBe(204)
    expect(dependencies.service.addWorkspaceMember).toHaveBeenCalledWith(actor, workspaceId, { userId: projectId, role: 'reviewer' })
    expect(dependencies.service.updateWorkspaceMemberRole).toHaveBeenCalledWith(actor, workspaceId, projectId, { role: 'annotator' })
    expect(dependencies.service.removeWorkspaceMember).toHaveBeenCalledWith(actor, workspaceId, projectId)
    await app.close()
  })
})
