import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnnotationConflictError, createClass, createProject, listWorkspaces, listAllClasses, ResourceApiError, uploadDatasetImage, listDatasetImages, getAnnotationSnapshot, replaceAnnotationSnapshot, updateWorkspace, updateProject, updateDataset, updateClass, listWorkspaceMembers, addWorkspaceMember, updateWorkspaceMemberRole, removeWorkspaceMember, MAX_IMAGE_UPLOAD_BYTES } from './resourceClient'

describe('resource API client', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.cookie = 'ias_csrf=; Max-Age=0; Path=/'
    document.cookie = '__Host-ias_csrf=; Max-Age=0; Path=/'
  })

  it('loads membership-scoped workspaces with same-origin credentials', async () => {
    const body = { data: [{ id: 'workspace-1', name: 'Materials Lab', role: 'owner' }] }
    const fetchMock = vi.fn().mockResolvedValue(Response.json(body))
    vi.stubGlobal('fetch', fetchMock)
    await expect(listWorkspaces()).resolves.toEqual({ ...body, nextCursor: null })
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/workspaces?limit=100', { credentials: 'same-origin' })
  })

  it('sends opaque cursors as query parameters and preserves the next page cursor', async () => {
    const body = { data: [{ id: 'workspace-1', name: 'Materials Lab', role: 'owner' }], page: { nextCursor: 'keyset +/=' } }
    const fetchMock = vi.fn().mockResolvedValue(Response.json(body))
    vi.stubGlobal('fetch', fetchMock)
    await expect(listWorkspaces('prior +/')).resolves.toEqual({ data: body.data, nextCursor: body.page.nextCursor })
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/workspaces?limit=100&cursor=prior%20%2B%2F', { credentials: 'same-origin' })
  })

  it('traverses all annotation-class cursor pages when preparing an image for edit', async () => {
    const first = { data: [{ id: 'class-1', projectId: 'project-1', name: 'Scratch', color: '#e27636' }], page: { nextCursor: 'class-page-2' } }
    const second = { data: [{ id: 'class-2', projectId: 'project-1', name: 'Paint damage', color: '#123456' }], page: { nextCursor: null } }
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(first)).mockResolvedValueOnce(Response.json(second))
    vi.stubGlobal('fetch', fetchMock)
    await expect(listAllClasses('project-1')).resolves.toEqual([...first.data, ...second.data])
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/v1/projects/project-1/classes?limit=100', { credentials: 'same-origin' })
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/v1/projects/project-1/classes?limit=100&cursor=class-page-2', { credentials: 'same-origin' })
  })

  it('posts a project with JSON and the readable CSRF token', async () => {
    document.cookie = 'ias_csrf=csrf-token; Path=/'
    const body = { id: 'project-1', workspaceId: 'workspace-1', name: 'Inspection', description: '' }
    const fetchMock = vi.fn().mockResolvedValue(Response.json(body, { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(createProject('workspace-1', { name: 'Inspection', description: '' })).resolves.toEqual(body)
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/workspaces/workspace-1/projects', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf-token': 'csrf-token' },
      body: JSON.stringify({ name: 'Inspection', description: '' }),
    })
  })

  it('patches workspace, project, dataset, and class resources with CSRF protection', async () => {
    document.cookie = 'ias_csrf=csrf-token; Path=/'
    const workspace = { id: 'w-1', name: 'Materials', role: 'owner' }
    const project = { id: 'p-1', workspaceId: 'w-1', name: 'Review', description: '' }
    const dataset = { id: 'd-1', projectId: 'p-1', name: 'Batch' }
    const annotationClass = { id: 'c-1', projectId: 'p-1', name: 'Dent', color: '#123456' }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(workspace))
      .mockResolvedValueOnce(Response.json(project))
      .mockResolvedValueOnce(Response.json(dataset))
      .mockResolvedValueOnce(Response.json(annotationClass))
    vi.stubGlobal('fetch', fetchMock)
    await expect(updateWorkspace('w-1', { name: 'Materials' })).resolves.toEqual(workspace)
    await expect(updateProject('p-1', { name: 'Review', description: '' })).resolves.toEqual(project)
    await expect(updateDataset('d-1', { name: 'Batch' })).resolves.toEqual(dataset)
    await expect(updateClass('c-1', { name: 'Dent', color: '#123456' })).resolves.toEqual(annotationClass)
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method, init?.headers, init?.body])).toEqual([
      ['/api/v1/workspaces/w-1', 'PATCH', { 'content-type': 'application/json', 'x-csrf-token': 'csrf-token' }, JSON.stringify({ name: 'Materials' })],
      ['/api/v1/projects/p-1', 'PATCH', { 'content-type': 'application/json', 'x-csrf-token': 'csrf-token' }, JSON.stringify({ name: 'Review', description: '' })],
      ['/api/v1/datasets/d-1', 'PATCH', { 'content-type': 'application/json', 'x-csrf-token': 'csrf-token' }, JSON.stringify({ name: 'Batch' })],
      ['/api/v1/classes/c-1', 'PATCH', { 'content-type': 'application/json', 'x-csrf-token': 'csrf-token' }, JSON.stringify({ name: 'Dent', color: '#123456' })],
    ])
  })

  it('lists members and protects add, role update, and remove requests with CSRF', async () => {
    document.cookie = 'ias_csrf=csrf-token; Path=/'
    const member = { userId: '123e4567-e89b-42d3-a456-426614174000', displayName: 'Sam Reviewer', role: 'reviewer', joinedAt: '2026-12-01T12:00:00.000Z' }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json([member]))
      .mockResolvedValueOnce(Response.json(member, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ ...member, role: 'annotator' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(listWorkspaceMembers('workspace-1')).resolves.toEqual([member])
    await expect(addWorkspaceMember('workspace-1', { userId: member.userId, role: 'reviewer' })).resolves.toEqual(member)
    await expect(updateWorkspaceMemberRole('workspace-1', member.userId, 'annotator')).resolves.toEqual({ ...member, role: 'annotator' })
    await expect(removeWorkspaceMember('workspace-1', member.userId)).resolves.toBeUndefined()
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method, init?.headers, init?.body])).toEqual([
      ['/api/v1/workspaces/workspace-1/members', undefined, undefined, undefined],
      ['/api/v1/workspaces/workspace-1/members', 'POST', { 'x-csrf-token': 'csrf-token', 'content-type': 'application/json' }, JSON.stringify({ userId: member.userId, role: 'reviewer' })],
      [`/api/v1/workspaces/workspace-1/members/${member.userId}`, 'PATCH', { 'x-csrf-token': 'csrf-token', 'content-type': 'application/json' }, JSON.stringify({ role: 'annotator' })],
      [`/api/v1/workspaces/workspace-1/members/${member.userId}`, 'DELETE', { 'x-csrf-token': 'csrf-token' }, undefined],
    ])
  })

  it('rejects writes when the CSRF cookie is missing', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(createClass('project-1', { name: 'Rust', color: '#123456' })).rejects.toMatchObject({ status: 403, code: 'CSRF_MISSING' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('preserves structured authorization and validation errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ status: 403, code: 'FORBIDDEN', detail: 'Workspace administrator access is required.' }, { status: 403 })))
    await expect(listWorkspaces()).rejects.toMatchObject({ message: 'Workspace administrator access is required.', status: 403, code: 'FORBIDDEN' })
  })

  it('rejects malformed list payloads instead of trusting remote data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ data: [{ id: 'workspace-1', name: 'Missing role' }] })))
    await expect(listWorkspaces()).rejects.toBeInstanceOf(ResourceApiError)
    await expect(listWorkspaces()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  })

  it('uploads raw image bytes with server-side verification headers and validates its digest response', async () => {
    document.cookie = 'ias_csrf=csrf-token; Path=/'
    const bytes = new File(['png bytes'], 'inspection.png', { type: 'image/png' })
    const image = { id: 'image-1', projectId: 'project-1', datasetId: 'dataset-1', originalFilename: 'inspection.png', mediaType: 'image/png', byteSize: 9, width: 4, height: 3, sha256: 'a'.repeat(64), createdAt: '2026-12-02T00:00:00.000Z' }
    const fetchMock = vi.fn().mockResolvedValue(Response.json(image, { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(uploadDatasetImage('dataset-1', bytes)).resolves.toEqual(image)
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/datasets/dataset-1/images', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'image/png', 'x-image-filename': 'inspection.png', 'x-csrf-token': 'csrf-token' },
      body: bytes,
    })
  })

  it('refuses unsupported browser file types before calling the upload API', async () => {
    document.cookie = 'ias_csrf=csrf-token; Path=/'
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(uploadDatasetImage('dataset-1', new File(['not an image'], 'notes.txt', { type: 'text/plain' }))).rejects.toMatchObject({ status: 415 })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects images over the server byte limit before transmitting them', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const file = { name: 'oversized.png', type: 'image/png', size: MAX_IMAGE_UPLOAD_BYTES + 1 } as File
    await expect(uploadDatasetImage('dataset-1', file)).rejects.toMatchObject({ status: 413, code: 'IMAGE_TOO_LARGE' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uses a PNG filename fallback when browsers omit the file MIME type', async () => {
    document.cookie = 'ias_csrf=csrf-token; Path=/'
    const file = new File(['png'], 'sample.png', { type: '' })
    const image = { id: 'image-1', projectId: 'project-1', datasetId: 'dataset-1', originalFilename: 'sample.png', mediaType: 'image/png', byteSize: 3, width: 1, height: 1, sha256: 'a'.repeat(64), createdAt: '2026-12-02T00:00:00.000Z' }
    const fetchMock = vi.fn().mockResolvedValue(Response.json(image, { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(uploadDatasetImage('dataset-1', file)).resolves.toEqual(image)
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/datasets/dataset-1/images', expect.objectContaining({ headers: expect.objectContaining({ 'content-type': 'image/png' }) }))
  })

  it('checks the private image response MIME type before returning bytes', async () => {
    const blob = new Blob(['image'], { type: 'image/png' })
    const fetchMock = vi.fn().mockResolvedValue(new Response(blob, { headers: { 'content-type': 'image/png' } }))
    vi.stubGlobal('fetch', fetchMock)
    await expect((await import('./resourceClient')).getImageContent('image-1', 'image/png')).resolves.toEqual(blob)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html/>', { headers: { 'content-type': 'text/html' } })))
    await expect((await import('./resourceClient')).getImageContent('image-1', 'image/png')).rejects.toMatchObject({ status: 415 })
  })

  it('lists dataset image metadata with the trusted checksum', async () => {
    const image = { id: 'image-1', projectId: 'project-1', datasetId: 'dataset-1', originalFilename: 'inspection.png', mediaType: 'image/png', byteSize: 9, width: 4, height: 3, sha256: 'a'.repeat(64), createdAt: '2026-12-02T00:00:00.000Z' }
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ data: [image] }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(listDatasetImages('dataset-1')).resolves.toEqual({ data: [image], nextCursor: null })
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/datasets/dataset-1/images?limit=100', { credentials: 'same-origin' })
  })

  it('loads and replaces an annotation snapshot with a revision and trusted digest', async () => {
    document.cookie = 'ias_csrf=csrf-token; Path=/'
    const snapshot = { imageId: 'image-1', revision: 3, annotations: [{ id: 'box-1', classId: 'class-1', x: 1, y: 2, width: 3, height: 4 }] }
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(snapshot)).mockResolvedValueOnce(Response.json({ ...snapshot, revision: 4 }, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(getAnnotationSnapshot('image-1')).resolves.toEqual(snapshot)
    await expect(replaceAnnotationSnapshot('image-1', { expectedRevision: 3, sourceSha256: 'a'.repeat(64), annotations: snapshot.annotations })).resolves.toEqual({ ...snapshot, revision: 4 })
    expect(fetchMock).toHaveBeenLastCalledWith('/api/v1/images/image-1/annotations', {
      method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': 'csrf-token' },
      body: JSON.stringify({ expectedRevision: 3, sourceSha256: 'a'.repeat(64), annotations: snapshot.annotations }),
    })
  })

  it('surfaces annotation revision conflicts with the current server revision', async () => {
    document.cookie = 'ias_csrf=csrf-token; Path=/'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ status: 409, code: 'REVISION_CONFLICT', detail: 'Revision changed.', currentRevision: 7 }, { status: 409 })))
    const pending = replaceAnnotationSnapshot('image-1', { expectedRevision: 3, sourceSha256: 'a'.repeat(64), annotations: [] })
    await expect(pending).rejects.toBeInstanceOf(AnnotationConflictError)
    await expect(pending).rejects.toMatchObject({ status: 409, currentRevision: 7 })
  })
})
