import { readCsrfToken } from './sessionClient'

export type WorkspaceRole = 'owner' | 'admin' | 'annotator' | 'reviewer'
export type WorkspaceSummary = { id: string; name: string; role: WorkspaceRole }
export type WorkspaceMemberSummary = { userId: string; displayName: string; role: WorkspaceRole; joinedAt: string }
export type AssignableWorkspaceRole = Exclude<WorkspaceRole, 'owner'>
export type ProjectSummary = { id: string; workspaceId: string; name: string; description: string }
export type DatasetSummary = { id: string; projectId: string; name: string }
export type AnnotationClassSummary = { id: string; projectId: string; name: string; color: string }
export type ImageSummary = { id: string; projectId: string; datasetId: string; originalFilename: string; mediaType: 'image/png' | 'image/jpeg'; byteSize: number; width: number; height: number; sha256: string; createdAt: string }
export type ServerAnnotation = { id: string; classId: string; x: number; y: number; width: number; height: number }
export type AnnotationSnapshot = { imageId: string; revision: number; annotations: ServerAnnotation[] }

export type CollectionResponse<T> = { data: T[]; nextCursor?: string | null }
export const MAX_IMAGE_UPLOAD_BYTES = 25 * 1024 * 1024

export class ResourceApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ResourceApiError'
    this.status = status
    this.code = code
  }
}

export class AnnotationConflictError extends ResourceApiError {
  readonly currentRevision?: number
  constructor(message: string, status: number, code?: string, currentRevision?: number) { super(message, status, code); this.currentRevision = currentRevision }
}

export const listWorkspaces = (cursor?: string | null) => collection('/api/v1/workspaces', isWorkspace, cursor)
export const createWorkspace = (name: string) => entity('/api/v1/workspaces', { name }, isWorkspace)
export const updateWorkspace = (workspaceId: string, input: { name: string }) => patchEntity(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}`, input, isWorkspace)
export const listWorkspaceMembers = async (workspaceId: string): Promise<WorkspaceMemberSummary[]> => {
  const response = await requestResponse(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members`)
  const value: unknown = await response.json().catch(() => null)
  if (!Array.isArray(value) || !value.every(isWorkspaceMember)) throw new ResourceApiError('The workspace service returned an unexpected member list.', response.status, 'INVALID_RESPONSE')
  return value
}
export const addWorkspaceMember = async (workspaceId: string, input: { userId: string; role: AssignableWorkspaceRole }): Promise<WorkspaceMemberSummary> => {
  const value = await csrfMutation(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members`, 'POST', input)
  if (!isWorkspaceMember(value)) throw new ResourceApiError('The workspace service returned an unexpected member.', 201, 'INVALID_RESPONSE')
  return value
}
export const updateWorkspaceMemberRole = async (workspaceId: string, userId: string, role: AssignableWorkspaceRole): Promise<WorkspaceMemberSummary> => {
  const value = await csrfMutation(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`, 'PATCH', { role })
  if (!isWorkspaceMember(value)) throw new ResourceApiError('The workspace service returned an unexpected member.', 200, 'INVALID_RESPONSE')
  return value
}
export const removeWorkspaceMember = async (workspaceId: string, userId: string): Promise<void> => {
  await csrfMutation(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`, 'DELETE')
}
export const listProjects = (workspaceId: string, cursor?: string | null) => collection(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects`, isProject, cursor)
export const createProject = (workspaceId: string, input: { name: string; description: string }) => entity(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/projects`, input, isProject)
export const updateProject = (projectId: string, input: { name?: string; description?: string }) => patchEntity(`/api/v1/projects/${encodeURIComponent(projectId)}`, input, isProject)
export const listDatasets = (projectId: string, cursor?: string | null) => collection(`/api/v1/projects/${encodeURIComponent(projectId)}/datasets`, isDataset, cursor)
export const createDataset = (projectId: string, name: string) => entity(`/api/v1/projects/${encodeURIComponent(projectId)}/datasets`, { name }, isDataset)
export const updateDataset = (datasetId: string, input: { name: string }) => patchEntity(`/api/v1/datasets/${encodeURIComponent(datasetId)}`, input, isDataset)
export const listClasses = (projectId: string, cursor?: string | null) => collection(`/api/v1/projects/${encodeURIComponent(projectId)}/classes`, isClass, cursor)
export async function listAllClasses(projectId: string): Promise<AnnotationClassSummary[]> {
  const result: AnnotationClassSummary[] = []
  const seen = new Set<string>()
  let cursor: string | null = null
  for (let pageNumber = 0; pageNumber < 100; pageNumber += 1) {
    const page = await listClasses(projectId, cursor)
    result.push(...page.data)
    cursor = page.nextCursor ?? null
    if (!cursor) return result
    if (seen.has(cursor)) throw new ResourceApiError('The project service repeated a collection cursor.', 200, 'INVALID_CURSOR')
    seen.add(cursor)
  }
  throw new ResourceApiError('The project has too many classes to load safely in one operation.', 200, 'COLLECTION_TOO_LARGE')
}
export const createClass = (projectId: string, input: { name: string; color: string }) => entity(`/api/v1/projects/${encodeURIComponent(projectId)}/classes`, input, isClass)
export const updateClass = (classId: string, input: { name?: string; color?: string }) => patchEntity(`/api/v1/classes/${encodeURIComponent(classId)}`, input, isClass)
export const listDatasetImages = (datasetId: string, cursor?: string | null) => collection(`/api/v1/datasets/${encodeURIComponent(datasetId)}/images`, isImage, cursor)
export const uploadDatasetImage = async (datasetId: string, file: File): Promise<ImageSummary> => {
  if (file.size > MAX_IMAGE_UPLOAD_BYTES) throw new ResourceApiError('Image must be no larger than 25 MiB.', 413, 'IMAGE_TOO_LARGE')
  const token = readCsrfToken()
  if (!token) throw new ResourceApiError('Your session protection token is missing. Reload the page and try again.', 403, 'CSRF_MISSING')
  const mediaType = file.type === 'image/png' || file.type === 'image/jpeg'
    ? file.type
    : !file.type && /\.png$/i.test(file.name) ? 'image/png' : !file.type && /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : null
  if (!mediaType) throw new ResourceApiError('Choose a PNG or JPEG image.', 415, 'UNSUPPORTED_MEDIA_TYPE')
  const filename = file.name.replace(/[^\x20-\x7e]/g, '_').slice(0, 180) || 'image'
  const result = await request<unknown>(`/api/v1/datasets/${encodeURIComponent(datasetId)}/images`, {
    method: 'POST', headers: { 'content-type': mediaType, 'x-image-filename': filename, 'x-csrf-token': token }, body: file,
  })
  if (!isImage(result)) throw new ResourceApiError('The image service returned an unexpected response.', 201, 'INVALID_RESPONSE')
  return result
}
export const getImageContent = async (imageId: string, expectedMediaType?: ImageSummary['mediaType']): Promise<Blob> => {
  const response = await requestResponse(`/api/v1/images/${encodeURIComponent(imageId)}/content`)
  const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if ((contentType !== 'image/png' && contentType !== 'image/jpeg') || (expectedMediaType && contentType !== expectedMediaType)) {
    throw new ResourceApiError('The image service returned an unexpected content type.', 415, 'UNSUPPORTED_MEDIA_TYPE')
  }
  return response.blob()
}
export const getAnnotationSnapshot = async (imageId: string): Promise<AnnotationSnapshot> => {
  const value = await request<unknown>(`/api/v1/images/${encodeURIComponent(imageId)}/annotations`)
  if (!isAnnotationSnapshot(value)) throw new ResourceApiError('The annotation service returned an unexpected response.', 200, 'INVALID_RESPONSE')
  return value
}
export const replaceAnnotationSnapshot = async (imageId: string, input: { expectedRevision: number; sourceSha256: string; annotations: ServerAnnotation[] }): Promise<AnnotationSnapshot> => {
  const token = readCsrfToken()
  if (!token) throw new ResourceApiError('Your session protection token is missing. Reload the page and try again.', 403, 'CSRF_MISSING')
  let response: Response
  try {
    response = await fetch(`/api/v1/images/${encodeURIComponent(imageId)}/annotations`, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': token }, body: JSON.stringify(input) })
  } catch { throw new ResourceApiError('The annotation service could not be reached. Your local draft is preserved.', 0, 'NETWORK_ERROR') }
  if (!response.ok) {
    const problem = await readProblem(response)
    if (response.status === 409) throw new AnnotationConflictError(problem.message, response.status, problem.code, problem.currentRevision)
    throw new ResourceApiError(problem.message, response.status, problem.code)
  }
  const value: unknown = await response.json().catch(() => null)
  if (!isAnnotationSnapshot(value)) throw new ResourceApiError('The annotation service returned an unexpected response.', response.status, 'INVALID_RESPONSE')
  return value
}

async function entity<T>(path: string, body: unknown, isEntity: (value: unknown) => value is T): Promise<T> {
  const token = readCsrfToken()
  if (!token) throw new ResourceApiError('Your session protection token is missing. Reload the page and try again.', 403, 'CSRF_MISSING')
  const value = await request<unknown>(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': token },
    body: JSON.stringify(body),
  })
  if (!isEntity(value)) throw new ResourceApiError('The project service returned an unexpected response.', 201, 'INVALID_RESPONSE')
  return value
}

async function patchEntity<T>(path: string, body: unknown, isEntity: (value: unknown) => value is T): Promise<T> {
  const token = readCsrfToken()
  if (!token) throw new ResourceApiError('Your session protection token is missing. Reload the page and try again.', 403, 'CSRF_MISSING')
  const value = await request<unknown>(path, {
    method: 'PATCH', headers: { 'content-type': 'application/json', 'x-csrf-token': token }, body: JSON.stringify(body),
  })
  if (!isEntity(value)) throw new ResourceApiError('The project service returned an unexpected response.', 200, 'INVALID_RESPONSE')
  return value
}

async function csrfMutation(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<unknown> {
  const token = readCsrfToken()
  if (!token) throw new ResourceApiError('Your session protection token is missing. Reload the page and try again.', 403, 'CSRF_MISSING')
  const response = await requestResponse(path, {
    method,
    headers: { 'x-csrf-token': token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (response.status === 204) return undefined
  return response.json().catch(() => null)
}

async function collection<T>(path: string, isEntity: (value: unknown) => value is T, cursor?: string | null): Promise<CollectionResponse<T>> {
  const url = `${path}?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
  const value = await request<unknown>(url)
  if (!isRecord(value) || !Array.isArray(value.data) || !value.data.every(isEntity)
    || (value.page !== undefined && (!isRecord(value.page) || !(value.page.nextCursor === null || typeof value.page.nextCursor === 'string')))) {
    throw new ResourceApiError('The project service returned an unexpected response.', 200, 'INVALID_RESPONSE')
  }
  return { data: value.data, nextCursor: isRecord(value.page) && typeof value.page.nextCursor === 'string' ? value.page.nextCursor : null }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await requestResponse(path, init)
  try {
    const value: unknown = await response.json()
    if (isRecord(value)) return value as T
  } catch {
    // Fall through to the shared malformed-response message.
  }
  throw new ResourceApiError('The project service returned an unexpected response.', response.status, 'INVALID_RESPONSE')
}

async function requestResponse(path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response
  try {
    response = await fetch(path, { ...init, credentials: 'same-origin' })
  } catch {
    throw new ResourceApiError('The project service could not be reached. Your local annotation session is still available.', 0, 'NETWORK_ERROR')
  }

  if (!response.ok) {
    const problem = await readProblem(response)
    throw new ResourceApiError(problem.message, response.status, problem.code)
  }

  return response
}

async function readProblem(response: Response) {
  let message = `The service returned ${response.status}.`
  let code: string | undefined
  let currentRevision: number | undefined
  try {
    const problem: unknown = await response.json()
    if (isRecord(problem)) {
      if (typeof problem.detail === 'string') message = problem.detail
      else if (typeof problem.title === 'string') message = problem.title
      if (typeof problem.code === 'string') code = problem.code
      if (Number.isSafeInteger(problem.currentRevision)) currentRevision = problem.currentRevision as number
    }
  } catch { /* Keep a status-based message for non-JSON failures. */ }
  return { message, code, currentRevision }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}


function isWorkspace(value: unknown): value is WorkspaceSummary {
  return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string' && isRole(value.role)
}
function isWorkspaceMember(value: unknown): value is WorkspaceMemberSummary {
  return isRecord(value) && typeof value.userId === 'string' && typeof value.displayName === 'string' && isRole(value.role) && typeof value.joinedAt === 'string'
}
function isProject(value: unknown): value is ProjectSummary {
  return isRecord(value) && typeof value.id === 'string' && typeof value.workspaceId === 'string' && typeof value.name === 'string' && typeof value.description === 'string'
}
function isDataset(value: unknown): value is DatasetSummary {
  return isRecord(value) && typeof value.id === 'string' && typeof value.projectId === 'string' && typeof value.name === 'string'
}
function isClass(value: unknown): value is AnnotationClassSummary {
  return isRecord(value) && typeof value.id === 'string' && typeof value.projectId === 'string' && typeof value.name === 'string' && typeof value.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.color)
}
function isImage(value: unknown): value is ImageSummary {
  return isRecord(value) && typeof value.id === 'string' && typeof value.projectId === 'string' && typeof value.datasetId === 'string'
    && typeof value.originalFilename === 'string' && (value.mediaType === 'image/png' || value.mediaType === 'image/jpeg')
    && Number.isSafeInteger(value.byteSize) && (value.byteSize as number) > 0 && Number.isSafeInteger(value.width) && (value.width as number) > 0 && Number.isSafeInteger(value.height) && (value.height as number) > 0
    && typeof value.sha256 === 'string' && /^[0-9a-f]{64}$/.test(value.sha256) && typeof value.createdAt === 'string'
}
function isAnnotationSnapshot(value: unknown): value is AnnotationSnapshot {
  return isRecord(value) && typeof value.imageId === 'string' && Number.isSafeInteger(value.revision) && (value.revision as number) >= 0 && Array.isArray(value.annotations)
    && value.annotations.every((annotation) => isRecord(annotation) && typeof annotation.id === 'string' && typeof annotation.classId === 'string'
      && ['x', 'y'].every((key) => typeof annotation[key] === 'number' && Number.isFinite(annotation[key]) && annotation[key] >= 0)
      && ['width', 'height'].every((key) => typeof annotation[key] === 'number' && Number.isFinite(annotation[key]) && annotation[key] > 0))
}
function isRole(value: unknown): value is WorkspaceRole {
  return value === 'owner' || value === 'admin' || value === 'annotator' || value === 'reviewer'
}
