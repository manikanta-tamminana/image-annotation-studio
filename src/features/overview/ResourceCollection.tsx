import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { SessionStatus } from '../auth/sessionClient'
import {
  createClass,
  createDataset,
  createProject,
  createWorkspace,
  updateWorkspace,
  updateProject,
  updateDataset,
  updateClass,
  listWorkspaceMembers,
  addWorkspaceMember,
  updateWorkspaceMemberRole,
  removeWorkspaceMember,
  listClasses,
  listAllClasses,
  listDatasetImages,
  listDatasets,
  listProjects,
  listWorkspaces,
  uploadDatasetImage,
  ResourceApiError,
  type AnnotationClassSummary,
  type DatasetSummary,
  type ProjectSummary,
  type WorkspaceSummary,
  type WorkspaceMemberSummary,
  type AssignableWorkspaceRole,
  type ImageSummary,
} from '../auth/resourceClient'

type Props = {
  kind: 'projects' | 'datasets'
  sessionStatus: SessionStatus
  onOpenWorkspace: () => void
  onOpenProjects: () => void
  onSessionExpired: () => void
  onOpenImage?: (image: ImageSummary, classes: AnnotationClassSummary[]) => void
}
type ProjectEntry = { project: ProjectSummary; workspace: WorkspaceSummary }
type DatasetEntry = { dataset: DatasetSummary; project: ProjectSummary; workspace: WorkspaceSummary }

export function ResourceCollection({ kind, sessionStatus, onOpenWorkspace, onOpenProjects, onSessionExpired, onOpenImage = () => undefined }: Props) {
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([])
  const [projects, setProjects] = useState<ProjectEntry[]>([])
  const [datasets, setDatasets] = useState<DatasetEntry[]>([])
  const [classLists, setClassLists] = useState<Record<string, AnnotationClassSummary[]>>({})
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [workspaceName, setWorkspaceName] = useState('')
  const [projectName, setProjectName] = useState('')
  const [projectDescription, setProjectDescription] = useState('')
  const [workspaceId, setWorkspaceId] = useState('')
  const [viewWorkspaceId, setViewWorkspaceId] = useState('')
  const [datasetName, setDatasetName] = useState('')
  const [datasetProjectId, setDatasetProjectId] = useState('')
  const [classProjectId, setClassProjectId] = useState<string | null>(null)
  const [className, setClassName] = useState('')
  const [classColor, setClassColor] = useState('#277ca8')
  const [editingProject, setEditingProject] = useState<string | null>(null)
  const [editProjectName, setEditProjectName] = useState('')
  const [editProjectDescription, setEditProjectDescription] = useState('')
  const [editingDataset, setEditingDataset] = useState<string | null>(null)
  const [editDatasetName, setEditDatasetName] = useState('')
  const [editingClass, setEditingClass] = useState<string | null>(null)
  const [editClassName, setEditClassName] = useState('')
  const [editClassColor, setEditClassColor] = useState('#277ca8')
  const [editWorkspaceName, setEditWorkspaceName] = useState('')
  const [membersWorkspaceId, setMembersWorkspaceId] = useState<string | null>(null)
  const [membersByWorkspace, setMembersByWorkspace] = useState<Record<string, WorkspaceMemberSummary[]>>({})
  const [membersLoadingId, setMembersLoadingId] = useState<string | null>(null)
  const [memberRoleDrafts, setMemberRoleDrafts] = useState<Record<string, AssignableWorkspaceRole>>({})
  const [newMemberId, setNewMemberId] = useState('')
  const [newMemberRole, setNewMemberRole] = useState<AssignableWorkspaceRole>('annotator')
  const [classLoadingId, setClassLoadingId] = useState<string | null>(null)
  const [imageDatasetId, setImageDatasetId] = useState<string | null>(null)
  const [imagesByDataset, setImagesByDataset] = useState<Record<string, ImageSummary[]>>({})
  const [imageLoadingId, setImageLoadingId] = useState<string | null>(null)
  const [workspaceNextCursor, setWorkspaceNextCursor] = useState<string | null>(null)
  const [projectNextCursor, setProjectNextCursor] = useState<string | null>(null)
  const [datasetNextCursor, setDatasetNextCursor] = useState<string | null>(null)
  const [classNextCursors, setClassNextCursors] = useState<Record<string, string | null>>({})
  const [imageNextCursors, setImageNextCursors] = useState<Record<string, string | null>>({})
  const [cursorLoading, setCursorLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const workspacePage = await listWorkspaces()
      const nextWorkspaces = workspacePage.data
      setWorkspaceNextCursor(workspacePage.nextCursor ?? null)
      setWorkspaces(nextWorkspaces)
      const workspace = nextWorkspaces.find((entry) => entry.id === viewWorkspaceId) ?? nextWorkspaces.find(canManage) ?? nextWorkspaces[0]
      if (!workspace) {
        setProjects([])
        setDatasets([])
        setWorkspaceId('')
        setDatasetProjectId('')
        setViewWorkspaceId('')
        return
      }
      setViewWorkspaceId(workspace.id)
      setWorkspaceId((selected) => nextWorkspaces.some((entry) => entry.id === selected) ? selected : (canManage(workspace) ? workspace.id : nextWorkspaces.find(canManage)?.id ?? ''))
      const projectPage = await listProjects(workspace.id)
      setProjectNextCursor(projectPage.nextCursor ?? null)
      const projectRows = projectPage.data.map((project) => ({ project, workspace }))
      setProjects(projectRows)
      if (kind === 'datasets') {
        const selectedProject = projectRows.find(({ project }) => project.id === datasetProjectId)
          ?? projectRows.find(({ workspace: owner }) => canManage(owner))
          ?? projectRows[0]
        setDatasetProjectId(selectedProject?.project.id ?? '')
        const datasetPage = selectedProject ? await listDatasets(selectedProject.project.id) : { data: [], nextCursor: null }
        setDatasetNextCursor(datasetPage.nextCursor ?? null)
        const datasetRows = datasetPage.data.map((dataset) => ({ ...selectedProject!, dataset }))
        setDatasets(datasetRows)
      } else {
        setDatasets([])
      }
    } catch (cause) {
      if (cause instanceof ResourceApiError && cause.status === 401) onSessionExpired()
      setError(cause instanceof ResourceApiError ? cause.message : 'Could not load shared workspace data. Try again.')
    } finally {
      setLoading(false)
    }
  }, [datasetProjectId, kind, onSessionExpired, retry, viewWorkspaceId])

  useEffect(() => {
    if (sessionStatus.kind !== 'signed-in') return
    void load()
  }, [load, sessionStatus.kind])

  async function submit(event: FormEvent<HTMLFormElement>, operation: () => Promise<unknown>, success: string) {
    event.preventDefault()
    await perform(operation, success)
  }

  async function perform(operation: () => Promise<unknown>, success: string) {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await operation()
      setNotice(success)
      await load()
    } catch (cause) {
      if (cause instanceof ResourceApiError && cause.status === 401) onSessionExpired()
      setError(cause instanceof ResourceApiError ? cause.message : 'The change could not be saved. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function openClasses(projectId: string) {
    if (classProjectId === projectId) {
      setClassProjectId(null)
      return
    }
    setClassProjectId(projectId)
    if (classLists[projectId]) return
    setClassLoadingId(projectId)
    setError(null)
    try {
      const page = await listClasses(projectId)
      setClassLists((current) => ({ ...current, [projectId]: page.data }))
      setClassNextCursors((current) => ({ ...current, [projectId]: page.nextCursor ?? null }))
    } catch (cause) {
      if (cause instanceof ResourceApiError && cause.status === 401) onSessionExpired()
      setError(cause instanceof ResourceApiError ? cause.message : 'Could not load annotation classes. Try again.')
    } finally {
      setClassLoadingId(null)
    }
  }

  async function openImages(datasetId: string) {
    if (imageDatasetId === datasetId) { setImageDatasetId(null); return }
    setImageDatasetId(datasetId)
    setImageLoadingId(datasetId)
    setError(null)
    try {
      const page = await listDatasetImages(datasetId)
      setImagesByDataset((current) => ({ ...current, [datasetId]: page.data }))
      setImageNextCursors((current) => ({ ...current, [datasetId]: page.nextCursor ?? null }))
    } catch (cause) {
      if (cause instanceof ResourceApiError && cause.status === 401) onSessionExpired()
      setError(cause instanceof ResourceApiError ? cause.message : 'Could not load dataset images. Try again.')
    } finally { setImageLoadingId(null) }
  }

  async function toggleMembers(workspace: WorkspaceSummary) {
    if (membersWorkspaceId === workspace.id) { setMembersWorkspaceId(null); return }
    setMembersWorkspaceId(workspace.id)
    if (membersByWorkspace[workspace.id]) return
    setMembersLoadingId(workspace.id)
    setError(null)
    try {
      const members = await listWorkspaceMembers(workspace.id)
      setMembersByWorkspace((current) => ({ ...current, [workspace.id]: members }))
    } catch (cause) {
      if (cause instanceof ResourceApiError && cause.status === 401) onSessionExpired()
      setError(cause instanceof ResourceApiError ? cause.message : 'Could not load workspace members. Try again.')
    } finally { setMembersLoadingId(null) }
  }

  async function uploadImage(datasetId: string, file: File | undefined) {
    if (!file) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const image = await uploadDatasetImage(datasetId, file)
      setImagesByDataset((current) => ({ ...current, [datasetId]: [image, ...(current[datasetId] ?? [])].slice(0, 100) }))
      setNotice(`${image.originalFilename} uploaded and verified by the image service.`)
    } catch (cause) {
      if (cause instanceof ResourceApiError && cause.status === 401) onSessionExpired()
      setError(cause instanceof ResourceApiError ? cause.message : 'Image upload failed. Try again.')
    } finally { setBusy(false) }
  }

  async function loadMore(list: 'workspaces' | 'projects' | 'datasets' | 'classes' | 'images', parentId?: string) {
    setCursorLoading(true)
    setError(null)
    try {
      if (list === 'workspaces' && workspaceNextCursor) {
        const page = await listWorkspaces(workspaceNextCursor)
        setWorkspaces((current) => appendUnique(current, page.data))
        setWorkspaceNextCursor(page.nextCursor ?? null)
      } else if (list === 'projects' && projectNextCursor && viewWorkspaceId) {
        const page = await listProjects(viewWorkspaceId, projectNextCursor)
        const owner = workspaces.find((entry) => entry.id === viewWorkspaceId)
        if (owner) setProjects((current) => appendUnique(current, page.data.map((project) => ({ project, workspace: owner })), (entry) => entry.project.id))
        setProjectNextCursor(page.nextCursor ?? null)
      } else if (list === 'datasets' && datasetNextCursor && datasetProjectId) {
        const page = await listDatasets(datasetProjectId, datasetNextCursor)
        const selected = projects.find(({ project }) => project.id === datasetProjectId)
        if (selected) setDatasets((current) => appendUnique(current, page.data.map((dataset) => ({ ...selected, dataset })), (entry) => entry.dataset.id))
        setDatasetNextCursor(page.nextCursor ?? null)
      } else if (list === 'classes' && parentId && classNextCursors[parentId]) {
        const page = await listClasses(parentId, classNextCursors[parentId])
        setClassLists((current) => ({ ...current, [parentId]: appendUnique(current[parentId] ?? [], page.data) }))
        setClassNextCursors((current) => ({ ...current, [parentId]: page.nextCursor ?? null }))
      } else if (list === 'images' && parentId && imageNextCursors[parentId]) {
        const page = await listDatasetImages(parentId, imageNextCursors[parentId])
        setImagesByDataset((current) => ({ ...current, [parentId]: appendUnique(current[parentId] ?? [], page.data) }))
        setImageNextCursors((current) => ({ ...current, [parentId]: page.nextCursor ?? null }))
      }
    } catch (cause) {
      if (cause instanceof ResourceApiError && cause.status === 401) onSessionExpired()
      setError(cause instanceof ResourceApiError ? cause.message : 'Could not load the next page. Try again.')
    } finally { setCursorLoading(false) }
  }

  const manageWorkspaces = workspaces.filter(canManage)
  const manageableProjects = projects.filter(({ workspace }) => canManage(workspace))
  const copy = kind === 'projects'
    ? { title: 'Projects', eyebrow: 'ORGANIZE YOUR WORK', description: 'Projects group image collections and the labels used to annotate them.' }
    : { title: 'Datasets', eyebrow: 'IMAGE COLLECTIONS', description: 'Datasets keep related source images together for an annotation workflow.' }

  return (
    <section className="resource-page" aria-labelledby="resource-page-title">
      <header className="page-heading">
        <div><p className="eyebrow">{copy.eyebrow}</p><h1 id="resource-page-title">{copy.title}</h1><p className="workspace-subtitle">{copy.description}</p></div>
        <span className="remote-badge"><i /> SHARED WORKSPACE</span>
      </header>
      {error && <div className="resource-alert" role="alert"><span>{error}</span><button type="button" onClick={() => setRetry((value) => value + 1)} disabled={loading}>Retry</button></div>}
      {notice && <p className="resource-notice" role="status">{notice}</p>}
      {loading && <p className="resource-loading" role="status">Loading shared {kind}…</p>}
      {!loading && !error && kind === 'projects' && (
        <>
          <div className="resource-create-grid">
            <form className="surface-card resource-form" onSubmit={(event) => void submit(event, async () => {
              const created = await createWorkspace(workspaceName.trim())
              setWorkspaceName('')
              setWorkspaceId(created.id)
              setViewWorkspaceId(created.id)
            }, 'Workspace created.') }>
              <div><p className="eyebrow">START A TEAM SPACE</p><h2>New workspace</h2></div>
              <label htmlFor="workspace-name">Workspace name</label>
              <input id="workspace-name" maxLength={120} required value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} placeholder="e.g. Materials Lab" />
              <button type="submit" disabled={busy || !workspaceName.trim()}>{busy ? 'Saving…' : 'Create workspace'}</button>
            </form>
            <form className="surface-card resource-form" onSubmit={(event) => void submit(event, async () => {
              await createProject(workspaceId, { name: projectName.trim(), description: projectDescription.trim() })
              setProjectName('')
              setProjectDescription('')
            }, 'Project created with the default annotation classes.') }>
              <div><p className="eyebrow">DEFINE THE WORK</p><h2>New project</h2></div>
              <label htmlFor="project-workspace">Workspace</label>
              <select id="project-workspace" required value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)}>
                <option value="">Select a workspace</option>{manageWorkspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
              </select>
              <label htmlFor="project-name">Project name</label>
              <input id="project-name" maxLength={160} required value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder="e.g. Surface inspection" />
              <label htmlFor="project-description">Description <span>(optional)</span></label>
              <textarea id="project-description" maxLength={2000} rows={2} value={projectDescription} onChange={(event) => setProjectDescription(event.target.value)} placeholder="What will this project annotate?" />
              <button type="submit" disabled={busy || !workspaceId || !projectName.trim()}>{busy ? 'Saving…' : 'Create project'}</button>
              {!manageWorkspaces.length && <small>Create a workspace first. You become its owner and can create projects.</small>}
            </form>
          </div>
          <div className="resource-list-heading"><div><p className="eyebrow">YOUR WORK</p><h2>Projects <span>{projects.length}</span></h2></div><label className="resource-filter-label" htmlFor="view-workspace">Workspace<select id="view-workspace" value={viewWorkspaceId} onChange={(event) => { setViewWorkspaceId(event.target.value); setEditWorkspaceName(workspaces.find((workspace) => workspace.id === event.target.value)?.name ?? '') }}>{workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label></div>
          {workspaces.find((workspace) => workspace.id === viewWorkspaceId && canManage(workspace)) && <form className="resource-inline-form" aria-label="Edit workspace" onSubmit={(event) => void submit(event, async () => { await updateWorkspace(viewWorkspaceId, { name: editWorkspaceName.trim() }) }, 'Workspace updated.')}>
            <label htmlFor="edit-workspace-name">Rename workspace</label><input id="edit-workspace-name" maxLength={120} required value={editWorkspaceName || (workspaces.find((workspace) => workspace.id === viewWorkspaceId)?.name ?? '')} onChange={(event) => setEditWorkspaceName(event.target.value)} />
            <button type="submit" disabled={busy || !(editWorkspaceName || workspaces.find((workspace) => workspace.id === viewWorkspaceId)?.name)?.trim()}>Save workspace</button>
          </form>}
          {workspaces.find((workspace) => workspace.id === viewWorkspaceId && canManage(workspace)) && <div className="resource-members-panel">
            <button type="button" className="resource-text-action" aria-expanded={membersWorkspaceId === viewWorkspaceId} onClick={() => { const workspace = workspaces.find((entry) => entry.id === viewWorkspaceId); if (workspace) void toggleMembers(workspace) }}>
              {membersWorkspaceId === viewWorkspaceId ? 'Hide members' : 'Manage members'}
            </button>
            {membersWorkspaceId === viewWorkspaceId && <section className="resource-member-list" aria-label="Workspace members">
              {membersLoadingId === viewWorkspaceId && <p role="status">Loading workspace members…</p>}
              {(membersByWorkspace[viewWorkspaceId] ?? []).map((member) => {
                const isOwner = workspaces.find((entry) => entry.id === viewWorkspaceId)?.role === 'owner'
                return <article className="resource-member-row" key={member.userId}>
                  <div><strong>{member.displayName}</strong><small>Joined {formatDate(member.joinedAt)}</small></div>
                  {isOwner && member.role !== 'owner' ? <form className="resource-member-actions" aria-label={`Manage ${member.displayName}`} onSubmit={(event) => void submit(event, async () => {
                    const updated = await updateWorkspaceMemberRole(viewWorkspaceId, member.userId, memberRoleDrafts[member.userId] ?? member.role as AssignableWorkspaceRole)
                    setMembersByWorkspace((current) => ({ ...current, [viewWorkspaceId]: (current[viewWorkspaceId] ?? []).map((entry) => entry.userId === updated.userId ? updated : entry) }))
                  }, `${member.displayName}'s role updated.`)}>
                    <span className="resource-member-current-role">{member.role}</span>
                    <label className="sr-only" htmlFor={`member-role-${member.userId}`}>Role for {member.displayName}</label>
                    <select id={`member-role-${member.userId}`} value={memberRoleDrafts[member.userId] ?? member.role} onChange={(event) => setMemberRoleDrafts((current) => ({ ...current, [member.userId]: event.target.value as AssignableWorkspaceRole }))}>
                      <option value="admin">Admin</option><option value="annotator">Annotator</option><option value="reviewer">Reviewer</option>
                    </select>
                    <button type="submit" disabled={busy || (memberRoleDrafts[member.userId] ?? member.role) === member.role}>Save role</button>
                    <button type="button" className="resource-secondary-action" aria-label={`Remove ${member.displayName}`} disabled={busy} onClick={() => void perform(async () => {
                      await removeWorkspaceMember(viewWorkspaceId, member.userId)
                      setMembersByWorkspace((current) => ({ ...current, [viewWorkspaceId]: (current[viewWorkspaceId] ?? []).filter((entry) => entry.userId !== member.userId) }))
                    }, `${member.displayName} removed from the workspace.`)}>Remove</button>
                  </form> : <span className="resource-member-role">{member.role}</span>}
                </article>
              })}
              {isOwnerWorkspace(workspaces, viewWorkspaceId) && <form className="resource-inline-form resource-member-add" aria-label="Add existing workspace member" onSubmit={(event) => void submit(event, async () => {
                const added = await addWorkspaceMember(viewWorkspaceId, { userId: newMemberId.trim(), role: newMemberRole })
                setMembersByWorkspace((current) => ({ ...current, [viewWorkspaceId]: [...(current[viewWorkspaceId] ?? []), added] }))
                setNewMemberId('')
              }, 'Existing account added to workspace.') }>
                <label htmlFor="new-member-id">Existing account user ID</label><input id="new-member-id" required pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}" value={newMemberId} onChange={(event) => setNewMemberId(event.target.value)} placeholder="UUID" />
                <label htmlFor="new-member-role">Role</label><select id="new-member-role" value={newMemberRole} onChange={(event) => setNewMemberRole(event.target.value as AssignableWorkspaceRole)}><option value="admin">Admin</option><option value="annotator">Annotator</option><option value="reviewer">Reviewer</option></select>
                <button type="submit" disabled={busy || !newMemberId.trim()}>Add existing account</button>
                <small>Invitations and account search are not available; use the ID of an existing account.</small>
              </form>}
            </section>}
          </div>}
          {workspaceNextCursor && <button type="button" className="resource-text-action" disabled={cursorLoading} onClick={() => void loadMore('workspaces')}>Load more workspaces</button>}
          {!projects.length && <div className="surface-card resource-empty"><strong>No projects yet</strong><p>Create a workspace, then add a project to establish its annotation classes.</p></div>}
          <div className="resource-card-list">{projects.map(({ project, workspace }) => (
            <article className="surface-card resource-record" key={project.id}>
              <div className="resource-record-title"><span className="record-icon">▦</span><div><h3>{project.name}</h3><p>{workspace.name} · {workspace.role}</p></div></div>
              {project.description && <p className="resource-description">{project.description}</p>}
              {canManage(workspace) && (editingProject === project.id ? <form className="resource-inline-form" aria-label={`Edit ${project.name}`} onSubmit={(event) => void submit(event, async () => { await updateProject(project.id, { name: editProjectName.trim(), description: editProjectDescription.trim() }); setEditingProject(null) }, 'Project updated.')}>
                <label htmlFor={`edit-project-name-${project.id}`}>Project name</label><input id={`edit-project-name-${project.id}`} maxLength={160} required value={editProjectName} onChange={(event) => setEditProjectName(event.target.value)} />
                <label htmlFor={`edit-project-description-${project.id}`}>Description</label><textarea id={`edit-project-description-${project.id}`} maxLength={2000} rows={2} value={editProjectDescription} onChange={(event) => setEditProjectDescription(event.target.value)} />
                <button type="submit" disabled={busy || !editProjectName.trim()}>Save project</button><button type="button" className="resource-secondary-action" onClick={() => setEditingProject(null)}>Cancel</button>
              </form> : <button className="resource-text-action" type="button" onClick={() => { setEditingProject(project.id); setEditProjectName(project.name); setEditProjectDescription(project.description) }}>Edit project</button>)}
              {classProjectId === project.id && <div className="resource-class-list" aria-label={`${project.name} annotation classes`}>
                {(classLists[project.id] ?? []).map((annotationClass) => editingClass === annotationClass.id ? <form className="resource-inline-form" aria-label={`Edit ${annotationClass.name}`} key={annotationClass.id} onSubmit={(event) => void submit(event, async () => { const updated = await updateClass(annotationClass.id, { name: editClassName.trim(), color: editClassColor }); setClassLists((current) => ({ ...current, [project.id]: (current[project.id] ?? []).map((entry) => entry.id === updated.id ? updated : entry) })); setEditingClass(null) }, 'Annotation class updated.')}>
                  <label htmlFor={`edit-class-name-${annotationClass.id}`}>Class name</label><input id={`edit-class-name-${annotationClass.id}`} maxLength={80} required value={editClassName} onChange={(event) => setEditClassName(event.target.value)} />
                  <label htmlFor={`edit-class-color-${annotationClass.id}`}>Class color</label><input id={`edit-class-color-${annotationClass.id}`} type="color" value={editClassColor} onChange={(event) => setEditClassColor(event.target.value)} />
                  <button type="submit" disabled={busy || !editClassName.trim()}>Save class</button><button type="button" className="resource-secondary-action" onClick={() => setEditingClass(null)}>Cancel</button>
                </form> : <span className="resource-class-chip" key={annotationClass.id}><i style={{ backgroundColor: annotationClass.color }} />{annotationClass.name}{canManage(workspace) && <button type="button" aria-label={`Edit class ${annotationClass.name}`} onClick={() => { setEditingClass(annotationClass.id); setEditClassName(annotationClass.name); setEditClassColor(annotationClass.color) }}>Edit</button>}</span>)}
                {classLoadingId === project.id && <span className="resource-muted">Loading classes…</span>}
                {!classLoadingId && !classLists[project.id]?.length && <span className="resource-muted">No active classes</span>}
                {classNextCursors[project.id] && <button type="button" disabled={cursorLoading} onClick={() => void loadMore('classes', project.id)}>Load more classes</button>}
              </div>}
              {canManage(workspace) && (classProjectId === project.id ? (
                <form className="resource-inline-form" onSubmit={(event) => void submit(event, async () => {
                  const created = await createClass(project.id, { name: className.trim(), color: classColor })
                  setClassLists((current) => ({ ...current, [project.id]: [...(current[project.id] ?? []), created] }))
                  setClassName('')
                }, 'Annotation class added.') }>
                  <label className="sr-only" htmlFor={`class-name-${project.id}`}>New class name</label>
                  <input id={`class-name-${project.id}`} maxLength={80} required value={className} onChange={(event) => setClassName(event.target.value)} placeholder="Class name" />
                  <label className="sr-only" htmlFor={`class-color-${project.id}`}>Class color</label>
                  <input id={`class-color-${project.id}`} type="color" value={classColor} onChange={(event) => setClassColor(event.target.value)} />
                  <button type="submit" disabled={busy || !className.trim()}>Add class</button>
                  <button type="button" className="resource-secondary-action" onClick={() => setClassProjectId(null)}>Cancel</button>
                </form>
              ) : <button className="resource-text-action" type="button" onClick={() => void openClasses(project.id)}>{classProjectId === project.id ? 'Hide classes' : 'Manage classes'}</button>)}
            </article>
          ))}</div>
          {projectNextCursor && <button type="button" className="resource-text-action" disabled={cursorLoading} onClick={() => void loadMore('projects')}>{cursorLoading ? 'Loading…' : 'Load more projects'}</button>}
          {(projects.length >= 100 || workspaces.length >= 100) && <p className="resource-muted">Workspace and project lists are capped at 100 items.</p>}
          {Object.values(classLists).some((classes) => classes.length >= 100) && <p className="resource-muted">Class lists are capped at 100 items.</p>}
        </>
      )}
      {!loading && !error && kind === 'datasets' && (
        <>
          <form className="surface-card resource-form dataset-create-form" onSubmit={(event) => void submit(event, async () => {
            await createDataset(datasetProjectId, datasetName.trim())
            setDatasetName('')
          }, 'Dataset created.') }>
            <div><p className="eyebrow">GROUP SOURCE IMAGES</p><h2>New dataset</h2></div>
            <label htmlFor="view-workspace">Workspace</label>
            <select id="view-workspace" required value={viewWorkspaceId} onChange={(event) => setViewWorkspaceId(event.target.value)}>
              {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
            </select>
            {workspaceNextCursor && <button type="button" className="resource-text-action" disabled={cursorLoading} onClick={() => void loadMore('workspaces')}>Load more workspaces</button>}
            <label htmlFor="dataset-project">Project</label>
            <select id="dataset-project" required value={datasetProjectId} onChange={(event) => setDatasetProjectId(event.target.value)}>
              <option value="">Select a project</option>{manageableProjects.map(({ project, workspace }) => <option key={project.id} value={project.id}>{project.name} · {workspace.name}</option>)}
            </select>
            {projectNextCursor && <button type="button" className="resource-text-action" disabled={cursorLoading} onClick={() => void loadMore('projects')}>{cursorLoading ? 'Loading…' : 'Load more projects'}</button>}
            <label htmlFor="dataset-name">Dataset name</label>
            <input id="dataset-name" maxLength={160} required value={datasetName} onChange={(event) => setDatasetName(event.target.value)} placeholder="e.g. Inspection batch 01" />
            <button type="submit" disabled={busy || !datasetProjectId || !datasetName.trim()}>{busy ? 'Saving…' : 'Create dataset'}</button>
          </form>
          <div className="resource-list-heading"><div><p className="eyebrow">YOUR COLLECTIONS</p><h2>Datasets <span>{datasets.length}</span></h2></div><p>Images are validated and stored privately by the configured service.</p></div>
          {!projects.length && <div className="surface-card resource-empty"><strong>Start with a project</strong><p>Datasets belong to a project. Create your first project and its label classes first.</p><button type="button" onClick={onOpenProjects}>Go to Projects</button></div>}
          {!!projects.length && !datasets.length && <div className="surface-card resource-empty"><strong>No datasets yet</strong><p>Create a dataset to organize images for the selected project.</p></div>}
          <div className="resource-card-list">{datasets.map(({ dataset, project, workspace }) => <article className="surface-card resource-record" key={dataset.id}>
            <div className="resource-record-title"><span className="record-icon">▤</span><div><h3>{dataset.name}</h3><p>{project.name} · {workspace.name}</p></div></div>
            {canManage(workspace) && (editingDataset === dataset.id ? <form className="resource-inline-form" aria-label={`Edit ${dataset.name}`} onSubmit={(event) => void submit(event, async () => { await updateDataset(dataset.id, { name: editDatasetName.trim() }); setEditingDataset(null) }, 'Dataset updated.')}>
              <label htmlFor={`edit-dataset-name-${dataset.id}`}>Dataset name</label><input id={`edit-dataset-name-${dataset.id}`} maxLength={160} required value={editDatasetName} onChange={(event) => setEditDatasetName(event.target.value)} />
              <button type="submit" disabled={busy || !editDatasetName.trim()}>Save dataset</button><button type="button" className="resource-secondary-action" onClick={() => setEditingDataset(null)}>Cancel</button>
            </form> : <button className="resource-text-action" type="button" onClick={() => { setEditingDataset(dataset.id); setEditDatasetName(dataset.name) }}>Edit dataset</button>)}
            <div className="resource-upload-actions">
              <button type="button" className="resource-text-action" onClick={() => void openImages(dataset.id)}>{imageDatasetId === dataset.id ? 'Hide images' : 'Manage images'}</button>
              {['owner', 'admin', 'annotator'].includes(workspace.role) && <label className="resource-upload-control">Upload PNG or JPEG<input aria-label={`Upload image to ${dataset.name}`} type="file" accept="image/png,image/jpeg" disabled={busy} onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void uploadImage(dataset.id, file) }} /></label>}
            </div>
            {imageDatasetId === dataset.id && <div className="resource-image-list" aria-label={`${dataset.name} images`}>
              {imageLoadingId === dataset.id && <span className="resource-muted" role="status">Loading images…</span>}
              {(imagesByDataset[dataset.id] ?? []).map((image) => <div className="resource-image-row" key={image.id}><strong>{image.originalFilename}</strong><span>{image.width} × {image.height} px · {formatBytes(image.byteSize)}</span><code title="Server verified SHA-256">{image.sha256.slice(0, 12)}…</code><button type="button" onClick={async () => { try { const classes = await listAllClasses(project.id); onOpenImage(image, classes) } catch (cause) { if (cause instanceof ResourceApiError && cause.status === 401) onSessionExpired(); setError(cause instanceof ResourceApiError ? cause.message : 'Could not load project classes.') } }}>Annotate</button></div>)}
              {!imageLoadingId && !imagesByDataset[dataset.id]?.length && <span className="resource-muted">No images uploaded yet.</span>}
              {imageNextCursors[dataset.id] && <button type="button" disabled={cursorLoading} onClick={() => void loadMore('images', dataset.id)}>Load more images</button>}
              {(imagesByDataset[dataset.id]?.length ?? 0) >= 100 && <span className="resource-muted">Image lists are capped at 100 items.</span>}
            </div>}
          </article>)}</div>
          {datasets.length >= 100 && <p className="resource-muted">Dataset lists are capped at 100 items per project.</p>}
          {datasetNextCursor && <button type="button" className="resource-text-action" disabled={cursorLoading} onClick={() => void loadMore('datasets')}>{cursorLoading ? 'Loading…' : 'Load more datasets'}</button>}
          <p className="chart-caption">Shared image annotations sync to the configured backend. Standalone local sessions remain stored only in this browser.</p>
        </>
      )}
      {sessionStatus.kind === 'signed-in' && !loading && !error && kind === 'projects' && !projects.length && <p className="chart-caption">Shared records are scoped to your signed-in workspace memberships.</p>}
      {sessionStatus.kind === 'signed-in' && !loading && !error && kind === 'datasets' && !datasets.length && <p className="chart-caption">Create a dataset to upload PNG or JPEG source images.</p>}
      <div className="resource-footer-actions"><button type="button" className="resource-text-action" onClick={onOpenWorkspace}>Open local annotation studio</button></div>
    </section>
  )
}

export function ResourceAccessState({ sessionStatus }: { sessionStatus: SessionStatus }) {
  if (sessionStatus.kind === 'checking') return <section className="surface-card resource-access-state"><p role="status">Checking your account…</p></section>
  if (sessionStatus.kind === 'signed-in') return <section className="surface-card resource-access-state"><p role="alert">Your signed-in session is available, but shared project APIs could not be loaded.</p><a href="/api/v1/auth/login">Refresh account connection</a></section>
  return <section className="surface-card collection-empty" aria-labelledby="resource-access-title"><div className="collection-illustration" aria-hidden="true"><span>▦</span><i /><b /></div><div className="collection-empty-copy"><p className="eyebrow">LOCAL-FIRST WORKSPACE</p><h2 id="resource-access-title">{sessionStatus.kind === 'signed-out' ? 'Sign in to manage shared projects and datasets.' : 'Shared workspace access is not configured.'}</h2><p>The annotation studio remains available locally. Shared workspace records require a configured account and backend connection.</p>{sessionStatus.kind === 'signed-out' && <a className="button-primary button-large" href="/api/v1/auth/login">Sign in to continue <span aria-hidden="true">↗</span></a>}</div><span className="concept-label">LOCAL ANNOTATION STAYS AVAILABLE</span></section>
}

function canManage(workspace: WorkspaceSummary) {
  return workspace.role === 'owner' || workspace.role === 'admin'
}

function isOwnerWorkspace(workspaces: WorkspaceSummary[], workspaceId: string) {
  return workspaces.some((workspace) => workspace.id === workspaceId && workspace.role === 'owner')
}

function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'date unavailable' : date.toLocaleDateString()
}

function formatBytes(size: number) {
  return size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`
}


function appendUnique<T>(current: T[], incoming: T[], idOf: (item: T) => string = (item) => (item as { id: string }).id) {
  const ids = new Set(current.map(idOf))
  return [...current, ...incoming.filter((item) => !ids.has(idOf(item)))]
}
