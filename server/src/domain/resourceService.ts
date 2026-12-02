import type { Pool } from 'pg'
import { AnnotationValidationError } from './annotationValidation.js'
import { decodeNameCursor, decodeTimeCursor, namePage, timePage, type ListOptions, type ListPage } from './pagination.js'

export type ResourceActor = { userId: string }
export type WorkspaceSummary = { id: string; name: string; role: string }
export type ProjectSummary = { id: string; workspaceId: string; name: string; description: string }
export type DatasetSummary = { id: string; projectId: string; name: string }
export type ClassSummary = { id: string; projectId: string; name: string; color: string }
export type WorkspaceMemberSummary = { userId: string; displayName: string; role: 'owner' | 'admin' | 'annotator' | 'reviewer'; joinedAt: string }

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

export async function updateWorkspace(pool: Pool, actor: ResourceActor, workspaceId: string, nameInput: unknown): Promise<WorkspaceSummary> {
  const name = validateName(nameInput, 'name', 120)
  const result = await pool.query<WorkspaceSummary>(`
    UPDATE workspaces w SET name = $3
    FROM workspace_members m
    WHERE w.id = $1 AND m.workspace_id = w.id AND m.user_id = $2 AND m.role IN ('owner', 'admin')
    RETURNING w.id, w.name, m.role
  `, [workspaceId, actor.userId, name])
  const workspace = result.rows[0]
  if (!workspace) throw await workspaceAccessError(pool, workspaceId, actor.userId)
  return workspace
}

export async function listWorkspaceMembers(pool: Pool, actor: ResourceActor, workspaceId: string): Promise<WorkspaceMemberSummary[]> {
  await assertWorkspaceAdmin(pool, workspaceId, actor.userId)
  const result = await pool.query<WorkspaceMemberSummary>(`
    SELECT u.id AS "userId", u.display_name AS "displayName", m.role,
      to_char(m.joined_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "joinedAt"
    FROM workspace_members m JOIN users u ON u.id = m.user_id
    WHERE m.workspace_id = $1 ORDER BY m.joined_at, u.id
  `, [workspaceId])
  return result.rows
}

export async function addWorkspaceMember(
  pool: Pool, actor: ResourceActor, workspaceId: string, userIdInput: unknown, roleInput: unknown,
): Promise<WorkspaceMemberSummary> {
  const userId = validateUuid(userIdInput, 'userId')
  const role = validateAssignableRole(roleInput)
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN'); open = true
    await lockWorkspaceOwner(client, workspaceId, actor.userId)
    const user = await client.query('SELECT id FROM users WHERE id = $1', [userId])
    if (user.rowCount === 0) throw new ResourceServiceError(404, 'NOT_FOUND', 'User not found.')
    const result = await client.query<WorkspaceMemberSummary>(`
      INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1, $2, $3)
      RETURNING user_id AS "userId", (SELECT display_name FROM users WHERE id = user_id) AS "displayName", role,
        to_char(joined_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "joinedAt"
    `, [workspaceId, userId, role])
    const member = result.rows[0]
    if (!member) throw new Error('Member creation returned no row.')
    await client.query('COMMIT'); open = false
    return member
  } catch (error) {
    if (open) await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}

export async function updateWorkspaceMemberRole(
  pool: Pool, actor: ResourceActor, workspaceId: string, userIdInput: unknown, roleInput: unknown,
): Promise<WorkspaceMemberSummary> {
  const userId = validateUuid(userIdInput, 'userId')
  const role = validateAssignableRole(roleInput)
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN'); open = true
    await lockWorkspaceOwner(client, workspaceId, actor.userId)
    const result = await client.query<WorkspaceMemberSummary>(`
      UPDATE workspace_members m SET role = $3
      FROM users u WHERE m.workspace_id = $1 AND m.user_id = $2 AND u.id = m.user_id AND m.role <> 'owner'
      RETURNING u.id AS "userId", u.display_name AS "displayName", m.role,
        to_char(m.joined_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "joinedAt"
    `, [workspaceId, userId, role])
    const member = result.rows[0]
    if (!member) await missingOrOwnerMember(client, workspaceId, userId)
    await client.query('COMMIT'); open = false
    return member!
  } catch (error) {
    if (open) await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}

export async function removeWorkspaceMember(pool: Pool, actor: ResourceActor, workspaceId: string, userIdInput: unknown): Promise<void> {
  const userId = validateUuid(userIdInput, 'userId')
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN'); open = true
    await lockWorkspaceOwner(client, workspaceId, actor.userId)
    const result = await client.query(`
      DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND role <> 'owner'
    `, [workspaceId, userId])
    if (result.rowCount === 0) await missingOrOwnerMember(client, workspaceId, userId)
    await client.query('COMMIT'); open = false
  } catch (error) {
    if (open) await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { client.release() }
}

async function assertWorkspaceAdmin(pool: Pool, workspaceId: string, userId: string): Promise<void> {
  const result = await pool.query<{ role: string }>(`SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, userId])
  if (result.rows[0]?.role === 'owner' || result.rows[0]?.role === 'admin') return
  if (result.rows[0]) throw new ResourceServiceError(403, 'FORBIDDEN', 'Workspace administrator access is required.')
  throw new ResourceServiceError(404, 'NOT_FOUND', 'Workspace not found.')
}

async function lockWorkspaceOwner(client: import('pg').PoolClient, workspaceId: string, userId: string): Promise<void> {
  const owner = await client.query(`
    SELECT w.id FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
    WHERE w.id = $1 AND m.user_id = $2 AND m.role = 'owner' FOR UPDATE OF w, m
  `, [workspaceId, userId])
  if ((owner.rowCount ?? owner.rows.length) > 0) return
  const role = await client.query<{ role: string }>(`SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, userId])
  if (role.rows[0]) throw new ResourceServiceError(403, 'FORBIDDEN', 'Workspace owner access is required for member changes.')
  throw new ResourceServiceError(404, 'NOT_FOUND', 'Workspace not found.')
}

async function missingOrOwnerMember(client: import('pg').PoolClient, workspaceId: string, userId: string): Promise<never> {
  const result = await client.query<{ role: string }>(`SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, userId])
  if (result.rows[0]?.role === 'owner') throw new ResourceServiceError(403, 'FORBIDDEN', 'Workspace owners cannot be demoted or removed; use ownership transfer.')
  throw new ResourceServiceError(404, 'NOT_FOUND', 'Workspace member not found.')
}

function validateAssignableRole(value: unknown): 'admin' | 'annotator' | 'reviewer' {
  if (value !== 'admin' && value !== 'annotator' && value !== 'reviewer') {
    throw new AnnotationValidationError('Role must be admin, annotator, or reviewer; ownership requires a separate transfer.', 'role')
  }
  return value
}

function validateUuid(value: unknown, path: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new AnnotationValidationError(`${path} must be a UUID.`, path)
  }
  return value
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

export async function updateProject(
  pool: Pool, actor: ResourceActor, projectId: string, input: { name?: unknown; description?: unknown },
): Promise<ProjectSummary> {
  const name = input.name === undefined ? null : validateName(input.name, 'name', 160)
  const description = input.description === undefined ? null : validateDescription(input.description)
  if (name === null && description === null) throw new AnnotationValidationError('Provide name or description to update.', 'body')
  const result = await pool.query<ProjectSummary>(`
    UPDATE projects p SET name = COALESCE($3, p.name), description = COALESCE($4, p.description), updated_at = now()
    FROM workspace_members m
    WHERE p.id = $1 AND m.workspace_id = p.workspace_id AND m.user_id = $2 AND m.role IN ('owner', 'admin')
    RETURNING p.id, p.workspace_id AS "workspaceId", p.name, p.description
  `, [projectId, actor.userId, name, description])
  const project = result.rows[0]
  if (!project) throw await projectAccessError(pool, projectId, actor.userId)
  return project
}

export async function updateDataset(
  pool: Pool, actor: ResourceActor, datasetId: string, nameInput: unknown,
): Promise<DatasetSummary> {
  const name = validateName(nameInput, 'name', 160)
  const result = await pool.query<DatasetSummary>(`
    UPDATE datasets d SET name = $3, updated_at = now()
    FROM projects p JOIN workspace_members m ON m.workspace_id = p.workspace_id
    WHERE d.id = $1 AND p.id = d.project_id AND m.user_id = $2 AND m.role IN ('owner', 'admin')
    RETURNING d.id, d.project_id AS "projectId", d.name
  `, [datasetId, actor.userId, name])
  const dataset = result.rows[0]
  if (!dataset) {
    const access = await pool.query<{ role: string }>(`
      SELECT m.role FROM datasets d JOIN projects p ON p.id = d.project_id
      JOIN workspace_members m ON m.workspace_id = p.workspace_id
      WHERE d.id = $1 AND m.user_id = $2
    `, [datasetId, actor.userId])
    if (access.rows[0]) throw new ResourceServiceError(403, 'FORBIDDEN', 'Project administrator access is required.')
    throw new ResourceServiceError(404, 'NOT_FOUND', 'Dataset not found.')
  }
  return dataset
}

export async function updateClass(
  pool: Pool, actor: ResourceActor, classId: string, input: { name?: unknown; color?: unknown },
): Promise<ClassSummary> {
  const name = input.name === undefined ? null : validateName(input.name, 'name', 80)
  const color = input.color === undefined ? null : input.color
  if (name === null && color === null) throw new AnnotationValidationError('Provide name or color to update.', 'body')
  if (color !== null && (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color))) {
    throw new AnnotationValidationError('Color must be a six-digit hexadecimal value.', 'color')
  }
  const result = await pool.query<ClassSummary>(`
    UPDATE annotation_classes c SET name = COALESCE($3, c.name), color = COALESCE($4, c.color)
    FROM projects p JOIN workspace_members m ON m.workspace_id = p.workspace_id
    WHERE c.id = $1 AND p.id = c.project_id AND m.user_id = $2 AND m.role IN ('owner', 'admin')
      AND c.archived_at IS NULL
    RETURNING c.id, c.project_id AS "projectId", c.name, c.color
  `, [classId, actor.userId, name, color])
  const annotationClass = result.rows[0]
  if (!annotationClass) {
    const access = await pool.query<{ role: string }>(`
      SELECT m.role FROM annotation_classes c JOIN projects p ON p.id = c.project_id
      JOIN workspace_members m ON m.workspace_id = p.workspace_id
      WHERE c.id = $1 AND c.archived_at IS NULL AND m.user_id = $2
    `, [classId, actor.userId])
    if (access.rows[0]) throw new ResourceServiceError(403, 'FORBIDDEN', 'Project administrator access is required.')
    throw new ResourceServiceError(404, 'NOT_FOUND', 'Annotation class not found.')
  }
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
