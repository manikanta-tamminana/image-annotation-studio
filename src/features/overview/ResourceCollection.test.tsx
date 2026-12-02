import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResourceCollection } from './ResourceCollection'
import * as api from '../auth/resourceClient'

vi.mock('../auth/resourceClient', () => ({
  createClass: vi.fn(), createDataset: vi.fn(), createProject: vi.fn(), createWorkspace: vi.fn(), updateClass: vi.fn(), updateDataset: vi.fn(), updateProject: vi.fn(), updateWorkspace: vi.fn(),
  listWorkspaceMembers: vi.fn(), addWorkspaceMember: vi.fn(), updateWorkspaceMemberRole: vi.fn(), removeWorkspaceMember: vi.fn(),
  listClasses: vi.fn(), listAllClasses: vi.fn(), listDatasets: vi.fn(), listDatasetImages: vi.fn(), uploadDatasetImage: vi.fn(), listProjects: vi.fn(), listWorkspaces: vi.fn(),
  ResourceApiError: class ResourceApiError extends Error {
    status: number
    code?: string
    constructor(message: string, status: number, code?: string) { super(message); this.status = status; this.code = code }
  },
}))

const workspace = { id: 'w-1', name: 'Materials Lab', role: 'owner' as const }
const project = { id: 'p-1', workspaceId: workspace.id, name: 'Surface review', description: 'Inspect samples' }
const savedClass = { id: 'c-1', projectId: project.id, name: 'Scratch', color: '#e27636' }
const sessionStatus = { kind: 'signed-in' as const, profile: { userId: 'u-1', displayName: 'Reviewer', expiresAt: null, memberships: [] } }

const mocked = vi.mocked(api)

afterEach(() => cleanup())
beforeEach(() => {
  vi.clearAllMocks()
  mocked.listWorkspaces.mockResolvedValue({ data: [workspace] })
  mocked.listProjects.mockResolvedValue({ data: [{ ...project }] })
  mocked.listClasses.mockResolvedValue({ data: [{ ...savedClass }] })
  mocked.listDatasets.mockResolvedValue({ data: [] })
  mocked.listDatasetImages.mockResolvedValue({ data: [] })
  mocked.listAllClasses.mockResolvedValue([savedClass])
  mocked.uploadDatasetImage.mockResolvedValue({ id: 'image-1', projectId: project.id, datasetId: 'd-1', originalFilename: 'source.png', mediaType: 'image/png', byteSize: 12, width: 10, height: 8, sha256: 'a'.repeat(64), createdAt: '2026-12-02T00:00:00Z' })
  mocked.createClass.mockResolvedValue({ ...savedClass, id: 'c-2', name: 'Rust' })
  mocked.createDataset.mockResolvedValue({ id: 'd-1', projectId: project.id, name: 'Batch 1' })
  mocked.createProject.mockResolvedValue({ ...project })
  mocked.createWorkspace.mockResolvedValue({ ...workspace, id: 'w-2' })
  mocked.updateWorkspace.mockResolvedValue(workspace)
  mocked.updateProject.mockResolvedValue(project)
  mocked.updateDataset.mockResolvedValue({ id: 'd-1', projectId: project.id, name: 'Batch 1' })
  mocked.updateClass.mockResolvedValue(savedClass)
  mocked.listWorkspaceMembers.mockResolvedValue([])
  mocked.addWorkspaceMember.mockResolvedValue({ userId: '123e4567-e89b-42d3-a456-426614174000', displayName: 'Sam Reviewer', role: 'reviewer', joinedAt: '2026-12-01T12:00:00.000Z' })
  mocked.updateWorkspaceMemberRole.mockResolvedValue({ userId: '123e4567-e89b-42d3-a456-426614174001', displayName: 'Lee Annotator', role: 'annotator', joinedAt: '2026-12-01T12:00:00.000Z' })
  mocked.removeWorkspaceMember.mockResolvedValue(undefined)
})

function renderProjects() {
  return render(<ResourceCollection kind="projects" sessionStatus={sessionStatus} onOpenWorkspace={vi.fn()} onOpenProjects={vi.fn()} onSessionExpired={vi.fn()} />)
}

describe('authenticated resource collection', () => {
  it('loads project and class records from the shared API', async () => {
    renderProjects()
    expect(await screen.findByRole('heading', { name: 'Surface review' })).toBeTruthy()
    expect(screen.getByText('Materials Lab · owner')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Manage classes' }))
    expect(await screen.findByText('Scratch')).toBeTruthy()
    expect(mocked.listProjects).toHaveBeenCalledWith(workspace.id)
    expect(mocked.listClasses).toHaveBeenCalledWith(project.id)
  })

  it('creates an annotation class and refreshes the project list', async () => {
    mocked.listClasses.mockResolvedValueOnce({ data: [savedClass] }).mockResolvedValue({ data: [savedClass, { ...savedClass, id: 'c-2', name: 'Rust' }] })
    renderProjects()
    await screen.findByRole('heading', { name: 'Surface review' })
    fireEvent.click(screen.getByRole('button', { name: 'Manage classes' }))
    await screen.findByText('Scratch')
    fireEvent.change(screen.getByLabelText('New class name'), { target: { value: 'Rust' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add class' }))
    await waitFor(() => expect(mocked.createClass).toHaveBeenCalledWith(project.id, { name: 'Rust', color: '#277ca8' }))
    expect(await screen.findByText('Rust')).toBeTruthy()
  })

  it('edits a project through the owner-gated resource form', async () => {
    renderProjects()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit project' }))
    fireEvent.change(document.querySelector('#edit-project-name-p-1')!, { target: { value: 'Surface review v2' } })
    fireEvent.change(document.querySelector('#edit-project-description-p-1')!, { target: { value: 'Updated scope' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save project' }))
    await waitFor(() => expect(mocked.updateProject).toHaveBeenCalledWith(project.id, { name: 'Surface review v2', description: 'Updated scope' }))
  })

  it('renames the selected workspace for a manager', async () => {
    renderProjects()
    fireEvent.change(await screen.findByLabelText('Rename workspace'), { target: { value: 'Materials Team' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save workspace' }))
    await waitFor(() => expect(mocked.updateWorkspace).toHaveBeenCalledWith(workspace.id, { name: 'Materials Team' }))
  })

  it('hides resource edit controls from annotator members', async () => {
    mocked.listWorkspaces.mockResolvedValue({ data: [{ ...workspace, role: 'annotator' }] })
    renderProjects()
    expect(await screen.findByRole('heading', { name: 'Surface review' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Edit project' })).toBeNull()
    expect(screen.queryByLabelText('Rename workspace')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Manage classes' })).toBeNull()
  })

  it('loads the workspace roster and lets owners add, change, and remove members', async () => {
    const memberId = '123e4567-e89b-42d3-a456-426614174001'
    const member = { userId: memberId, displayName: 'Lee Annotator', role: 'reviewer' as const, joinedAt: '2026-12-01T12:00:00.000Z' }
    mocked.listWorkspaceMembers.mockResolvedValueOnce([member])
    renderProjects()
    fireEvent.click(await screen.findByRole('button', { name: 'Manage members' }))
    expect(await screen.findByText('Lee Annotator')).toBeTruthy()
    expect(mocked.listWorkspaceMembers).toHaveBeenCalledWith(workspace.id)
    fireEvent.change(document.querySelector(`#member-role-${memberId}`)!, { target: { value: 'annotator' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save role' }))
    await waitFor(() => expect(mocked.updateWorkspaceMemberRole).toHaveBeenCalledWith(workspace.id, memberId, 'annotator'))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Lee Annotator' }))
    await waitFor(() => expect(mocked.removeWorkspaceMember).toHaveBeenCalledWith(workspace.id, memberId))
    fireEvent.change(screen.getByLabelText('Existing account user ID'), { target: { value: '123e4567-e89b-42d3-a456-426614174002' } })
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'admin' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add existing account' }))
    await waitFor(() => expect(mocked.addWorkspaceMember).toHaveBeenCalledWith(workspace.id, { userId: '123e4567-e89b-42d3-a456-426614174002', role: 'admin' }))
  })

  it('allows admins to view the roster without owner-only membership mutations', async () => {
    mocked.listWorkspaces.mockResolvedValue({ data: [{ ...workspace, role: 'admin' }] })
    mocked.listWorkspaceMembers.mockResolvedValue([{ userId: '123e4567-e89b-42d3-a456-426614174001', displayName: 'Lee Annotator', role: 'annotator', joinedAt: '2026-12-01T12:00:00.000Z' }])
    renderProjects()
    fireEvent.click(await screen.findByRole('button', { name: 'Manage members' }))
    expect(await screen.findByText('Lee Annotator')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add existing account' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save role' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove Lee Annotator' })).toBeNull()
  })

  it('creates a project only in a selected manageable workspace', async () => {
    mocked.listProjects.mockResolvedValueOnce({ data: [] }).mockResolvedValue({ data: [project] })
    renderProjects()
    await screen.findByRole('heading', { name: 'Projects' })
    await waitFor(() => expect((document.querySelector('#project-workspace') as HTMLSelectElement).value).toBe(workspace.id))
    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'New review' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(mocked.createProject).toHaveBeenCalledWith(workspace.id, { name: 'New review', description: '' }))
  })

  it('creates a workspace and gives its owner access to project creation', async () => {
    const createdWorkspace = { id: 'w-2', name: 'New lab', role: 'owner' as const }
    mocked.listWorkspaces.mockResolvedValueOnce({ data: [] }).mockResolvedValue({ data: [createdWorkspace] })
    mocked.listProjects.mockResolvedValue({ data: [] })
    mocked.createWorkspace.mockResolvedValue(createdWorkspace)
    renderProjects()
    await screen.findByLabelText('Workspace name')
    fireEvent.change(screen.getByLabelText('Workspace name'), { target: { value: 'New lab' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }))
    await waitFor(() => expect(mocked.createWorkspace).toHaveBeenCalledWith('New lab'))
    await waitFor(() => expect((document.querySelector('#project-workspace') as HTMLSelectElement).value).toBe(createdWorkspace.id))
    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'After bootstrap' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(mocked.createProject).toHaveBeenCalledWith(createdWorkspace.id, { name: 'After bootstrap', description: '' }))
  })


  it('creates a dataset in a manageable project', async () => {
    const dataset = { id: 'd-1', projectId: project.id, name: 'Batch 1' }
    mocked.listDatasets.mockResolvedValueOnce({ data: [] }).mockResolvedValue({ data: [dataset] })
    const { container } = render(<ResourceCollection kind="datasets" sessionStatus={sessionStatus} onOpenWorkspace={vi.fn()} onOpenProjects={vi.fn()} onSessionExpired={vi.fn()} />)
    await screen.findByLabelText('Dataset name')
    await waitFor(() => expect((screen.getByLabelText('Project') as HTMLSelectElement).value).toBe(project.id))
    fireEvent.change(screen.getByLabelText('Dataset name'), { target: { value: 'Batch 1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create dataset' }))
    await waitFor(() => expect(mocked.createDataset).toHaveBeenCalledWith(project.id, 'Batch 1'))
    expect(await screen.findByText('Batch 1')).toBeTruthy()
    expect(container.querySelector('.resource-card-list')).toBeTruthy()
  })

  it('renames a dataset for a workspace manager', async () => {
    mocked.listDatasets.mockResolvedValue({ data: [{ id: 'd-1', projectId: project.id, name: 'Batch 1' }] })
    render(<ResourceCollection kind="datasets" sessionStatus={sessionStatus} onOpenWorkspace={vi.fn()} onOpenProjects={vi.fn()} onSessionExpired={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit dataset' }))
    fireEvent.change(document.querySelector('#edit-dataset-name-d-1')!, { target: { value: 'Batch 2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save dataset' }))
    await waitFor(() => expect(mocked.updateDataset).toHaveBeenCalledWith('d-1', { name: 'Batch 2' }))
  })

  it('edits an annotation class name and color for a manager', async () => {
    renderProjects()
    fireEvent.click(await screen.findByRole('button', { name: 'Manage classes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit class Scratch' }))
    fireEvent.change(document.querySelector('#edit-class-name-c-1')!, { target: { value: 'Dent' } })
    fireEvent.change(document.querySelector('#edit-class-color-c-1')!, { target: { value: '#123456' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save class' }))
    await waitFor(() => expect(mocked.updateClass).toHaveBeenCalledWith('c-1', { name: 'Dent', color: '#123456' }))
  })

  it('keeps a stable empty state and project navigation for datasets', async () => {
    mocked.listWorkspaces.mockResolvedValue({ data: [] })
    mocked.listProjects.mockResolvedValue({ data: [] })
    const onOpenProjects = vi.fn()
    render(<ResourceCollection kind="datasets" sessionStatus={sessionStatus} onOpenWorkspace={vi.fn()} onOpenProjects={onOpenProjects} onSessionExpired={vi.fn()} />)
    expect(await screen.findByText('Start with a project')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Go to Projects' }))
    expect(onOpenProjects).toHaveBeenCalledOnce()
  })

  it('lists private dataset images and uploads a raw PNG', async () => {
    const dataset = { id: 'd-1', projectId: project.id, name: 'Batch 1' }
    const image = { id: 'image-1', projectId: project.id, datasetId: dataset.id, originalFilename: 'source.png', mediaType: 'image/png' as const, byteSize: 12, width: 10, height: 8, sha256: 'a'.repeat(64), createdAt: '2026-12-02T00:00:00Z' }
    mocked.listDatasets.mockResolvedValue({ data: [dataset] })
    mocked.listDatasetImages.mockResolvedValue({ data: [image] })
    mocked.uploadDatasetImage.mockResolvedValueOnce({ ...image, id: 'image-2' })
    const { container } = render(<ResourceCollection kind="datasets" sessionStatus={sessionStatus} onOpenWorkspace={vi.fn()} onOpenProjects={vi.fn()} onSessionExpired={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Manage images' }))
    expect(await screen.findByText('source.png')).toBeTruthy()
    expect(mocked.listDatasetImages).toHaveBeenCalledWith(dataset.id)
    const input = screen.getByLabelText('Upload image to Batch 1') as HTMLInputElement
    const file = new File(['png'], 'source.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => expect(mocked.uploadDatasetImage).toHaveBeenCalledWith(dataset.id, file))
    expect(await screen.findByText(/uploaded and verified/)).toBeTruthy()
    expect(container.querySelector('.resource-image-list')).toBeTruthy()
  })

  it('loads every project class page before opening a shared image', async () => {
    const dataset = { id: 'd-1', projectId: project.id, name: 'Batch 1' }
    const image = { id: 'image-1', projectId: project.id, datasetId: dataset.id, originalFilename: 'source.png', mediaType: 'image/png' as const, byteSize: 12, width: 10, height: 8, sha256: 'a'.repeat(64), createdAt: '2026-12-02T00:00:00Z' }
    mocked.listDatasets.mockResolvedValue({ data: [dataset] })
    mocked.listDatasetImages.mockResolvedValue({ data: [image] })
    const onOpenImage = vi.fn()
    render(<ResourceCollection kind="datasets" sessionStatus={sessionStatus} onOpenWorkspace={vi.fn()} onOpenProjects={vi.fn()} onSessionExpired={vi.fn()} onOpenImage={onOpenImage} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Manage images' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Annotate' }))
    await waitFor(() => expect(onOpenImage).toHaveBeenCalledWith(image, [savedClass]))
    expect(mocked.listAllClasses).toHaveBeenCalledWith(project.id)
  })
})
