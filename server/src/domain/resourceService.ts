import type { Pool } from 'pg'
import { AnnotationValidationError } from './annotationValidation.js'
import { decodeNameCursor, decodeTimeCursor, namePage, timePage, type ListOptions, type ListPage } from './pagination.js'

export type ResourceActor = { userId: string }
export type WorkspaceSummary = { id: string; name: string; role: string }
export type ProjectSummary = { id: string; workspaceId: string; name: string; description: string }
export type DatasetSummary = { id: string; projectId: string; name: string }
export type ClassSummary = { id: string; projectId: string; name: string; color: string }

export class ResourceServiceError extends Error {
  constructor(readonly status: 403 | 404 | 409, readonly code: 'FORBIDDEN' | 'NOT_FOUND' | 'DUPLICATE_NAME', message: string) {
    super(message)
    this.name = 'ResourceServiceError'
  }
}

export async function listWorkspaces(pool: Pool, actor: ResourceActor, options: ListOptions = { limit: 50, cursor: null }): Promise<ListPage<WorkspaceSummary>> {
  const cursor = decodeTimeCursor(options.cursor)
  const result = await pool.query<WorkspaceSummary & { _cursorCreatedAt: string }>(`
    SELECT w.id, w.name, m.role, to_char(w.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "_cursorCreatedAt"
    FROM workspace_members AS m
    JOIN workspaces AS w ON w.id = m.workspace_id
    WHERE m.user_id = $1 AND ($2::timestamptz IS NULL OR (w.created_at, w.id) < ($2::timestamptz, $3::uuid))
    ORDER BY w.created_at DESC, w.id DESC
    LIMIT $4
  `, [actor.userId, cursor?.createdAt ?? null, cursor?.id ?? null, options.limit + 1])
  return timePage(result.rows, options.limit)
}

export async function createWorkspace(pool: Pool, actor: ResourceActor, name: unknown): Promise<WorkspaceSummary> {
  const workspaceName = validateName(name, 'name', 120)
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN')
    open = true
    const result = await client.query<{ id: string; name: string }>(`
      INSERT INTO workspaces (name, created_by_user_id) VALUES ($1, $2) RETURNING id, name
    `, [workspaceName, actor.userId])
    const workspace = result.rows[0]
    if (!workspace) throw new Error('Workspace creation returned no row.')
    await client.query(`
      INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')
    `, [workspace.id, actor.userId])
    await client.query('COMMIT')
    open = false
    return { ...workspace, role: 'owner' }
  } catch (error) {
    if (open) await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function listProjects(pool: Pool, actor: ResourceActor, workspaceId: string, options: ListOptions = { limit: 50, cursor: null }): Promise<ListPage<ProjectSummary>> {
  const cursor = decodeTimeCursor(options.cursor)
  const result = await pool.query<ProjectSummary & { _cursorCreatedAt: string }>(`
    SELECT p.id, p.workspace_id AS "workspaceId", p.name, p.description, to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "_cursorCreatedAt"
    FROM projects AS p
    JOIN workspace_members AS m ON m.workspace_id = p.workspace_id
    WHERE p.workspace_id = $1 AND m.user_id = $2 AND ($3::timestamptz IS NULL OR (p.created_at, p.id) < ($3::timestamptz, $4::uuid))
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT $5
  `, [workspaceId, actor.userId, cursor?.createdAt ?? null, cursor?.id ?? null, options.limit + 1])
  await assertWorkspaceMember(pool, workspaceId, actor.userId)
  return timePage(result.rows, options.limit)
}

export async function createProject(pool: Pool, actor: ResourceActor, workspaceId: string, input: { name: unknown; description?: unknown }): Promise<ProjectSummary> {
  const name = validateName(input.name, 'name', 160)
  const description = validateDescription(input.description)
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN')
    open = true
    const access = await client.query(`
      SELECT w.id FROM workspaces w
      JOIN workspace_members m ON m.workspace_id = w.id
      WHERE w.id = $1 AND m.user_id = $2 AND m.role IN ('owner', 'admin')
      FOR SHARE OF m
    `, [workspaceId, actor.userId])
    if (access.rowCount === 0) {
      await client.query('ROLLBACK')
      open = false
      throw await workspaceAccessError(pool, workspaceId, actor.userId)
    }
    const result = await client.query<ProjectSummary>(`
      INSERT INTO projects (workspace_id, name, description, created_by_user_id)
      VALUES ($1, $2, $3, $4)
      RETURNING id, workspace_id AS "workspaceId", name, description
    `, [workspaceId, name, description, actor.userId])
    const project = result.rows[0]
    if (!project) throw new Error('Project creation returned no row.')
    await client.query(`
      INSERT INTO annotation_classes (project_id, name, color)
      VALUES ($1, 'Scratch', '#e27636'), ($1, 'Crack', '#bd4e71'), ($1, 'Defect', '#277ca8')
    `, [project.id])
    await client.query('COMMIT')
    open = false
    return project
  } catch (error) {
    if (open) await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function listDatasets(pool: Pool, actor: ResourceActor, projectId: string, options: ListOptions = { limit: 50, cursor: null }): Promise<ListPage<DatasetSummary>> {
  const cursor = decodeTimeCursor(options.cursor)
  const result = await pool.query<DatasetSummary & { _cursorCreatedAt: string }>(`
    SELECT d.id, d.project_id AS "projectId", d.name, to_char(d.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "_cursorCreatedAt"
    FROM datasets AS d
    JOIN projects AS p ON p.id = d.project_id
    JOIN workspace_members AS m ON m.workspace_id = p.workspace_id
    WHERE p.id = $1 AND m.user_id = $2 AND ($3::timestamptz IS NULL OR (d.created_at, d.id) < ($3::timestamptz, $4::uuid))
    ORDER BY d.created_at DESC, d.id DESC
    LIMIT $5
  `, [projectId, actor.userId, cursor?.createdAt ?? null, cursor?.id ?? null, options.limit + 1])
  await assertProjectMember(pool, projectId, actor.userId)
  return timePage(result.rows, options.limit)
}

export async function createDataset(pool: Pool, actor: ResourceActor, projectId: string, nameInput: unknown): Promise<DatasetSummary> {
  const name = validateName(nameInput, 'name', 160)
  const result = await pool.query<DatasetSummary>(`
    INSERT INTO datasets (project_id, name, created_by_user_id)
    SELECT p.id, $3, $2
    FROM projects AS p
    JOIN workspace_members AS m ON m.workspace_id = p.workspace_id AND m.user_id = $2
    WHERE p.id = $1 AND m.role IN ('owner', 'admin')
    RETURNING id, project_id AS "projectId", name
  `, [projectId, actor.userId, name])
  const dataset = result.rows[0]
  if (!dataset) throw await projectAccessError(pool, projectId, actor.userId)
  return dataset
}

export async function listClasses(pool: Pool, actor: ResourceActor, projectId: string, options: ListOptions = { limit: 50, cursor: null }): Promise<ListPage<ClassSummary>> {
  const cursor = decodeNameCursor(options.cursor)
  const result = await pool.query<ClassSummary & { _cursorName: string }>(`
    SELECT c.id, c.project_id AS "projectId", c.name, c.color, lower(c.name) AS "_cursorName"
    FROM annotation_classes AS c
    JOIN projects AS p ON p.id = c.project_id
    JOIN workspace_members AS m ON m.workspace_id = p.workspace_id
    WHERE p.id = $1 AND m.user_id = $2 AND c.archived_at IS NULL
      AND ($3::text IS NULL OR lower(c.name) > $3::text OR (lower(c.name) = $3::text AND c.id > $4::uuid))
    ORDER BY lower(c.name), c.id
    LIMIT $5
  `, [projectId, actor.userId, cursor?.name ?? null, cursor?.id ?? null, options.limit + 1])
  await assertProjectMember(pool, projectId, actor.userId)
  return namePage(result.rows, options.limit)
}

export async function createClass(pool: Pool, actor: ResourceActor, projectId: string, input: { name: unknown; color: unknown }): Promise<ClassSummary> {
  const name = validateName(input.name, 'name', 80)
  if (typeof input.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(input.color)) {
    throw new AnnotationValidationError('Color must be a six-digit hexadecimal value.', 'color')
  }
  const result = await pool.query<ClassSummary>(`
    INSERT INTO annotation_classes (project_id, name, color)
    SELECT p.id, $3, $4
    FROM projects AS p
    JOIN workspace_members AS m ON m.workspace_id = p.workspace_id AND m.user_id = $2
    WHERE p.id = $1 AND m.role IN ('owner', 'admin')
    RETURNING id, project_id AS "projectId", name, color
  `, [projectId, actor.userId, name, input.color])
  const annotationClass = result.rows[0]
  if (!annotationClass) throw await projectAccessError(pool, projectId, actor.userId)
  return annotationClass
}

async function assertWorkspaceMember(pool: Pool, workspaceId: string, userId: string): Promise<void> {
  const result = await pool.query('SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, userId])
  if (result.rowCount === 0) throw new ResourceServiceError(404, 'NOT_FOUND', 'Workspace not found.')
}

async function assertProjectMember(pool: Pool, projectId: string, userId: string): Promise<void> {
  const result = await pool.query(`
    SELECT 1 FROM projects p JOIN workspace_members m ON m.workspace_id = p.workspace_id
    WHERE p.id = $1 AND m.user_id = $2
  `, [projectId, userId])
  if (result.rowCount === 0) throw new ResourceServiceError(404, 'NOT_FOUND', 'Project not found.')
}

async function workspaceAccessError(pool: Pool, workspaceId: string, userId: string): Promise<ResourceServiceError> {
  const result = await pool.query('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, userId])
  if (result.rows[0]) return new ResourceServiceError(403, 'FORBIDDEN', 'Workspace administrator access is required.')
  return new ResourceServiceError(404, 'NOT_FOUND', 'Workspace not found.')
}

async function projectAccessError(pool: Pool, projectId: string, userId: string): Promise<ResourceServiceError> {
  const result = await pool.query(`
    SELECT m.role FROM projects p JOIN workspace_members m ON m.workspace_id = p.workspace_id
    WHERE p.id = $1 AND m.user_id = $2
  `, [projectId, userId])
  if (result.rows[0]) return new ResourceServiceError(403, 'FORBIDDEN', 'Project administrator access is required.')
  return new ResourceServiceError(404, 'NOT_FOUND', 'Project not found.')
}

function validateName(value: unknown, path: string, maxLength: number): string {
  if (typeof value !== 'string' || value.trim().length < 1 || value.trim().length > maxLength) {
    throw new AnnotationValidationError(`Name must be 1–${maxLength} characters.`, path)
  }
  return value.trim()
}

function validateDescription(value: unknown): string {
  if (value === undefined) return ''
  if (typeof value !== 'string' || value.length > 2000) {
    throw new AnnotationValidationError('Description must be at most 2000 characters.', 'description')
  }
  return value.trim()
}
