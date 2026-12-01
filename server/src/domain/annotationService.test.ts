import { describe, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'
import {
  AnnotationServiceError,
  getImageAnnotations,
  replaceImageAnnotations,
} from './annotationService.js'
import { AnnotationValidationError } from './annotationValidation.js'

const userId = '10000000-0000-4000-8000-000000000001'
const imageId = '20000000-0000-4000-8000-000000000002'
const projectId = '30000000-0000-4000-8000-000000000003'
const classId = '40000000-0000-4000-8000-000000000004'
const digest = 'a'.repeat(64)
const validAnnotation = { id: 'box-1', classId, x: 10, y: 20, width: 30, height: 40 }

describe('replaceImageAnnotations', () => {
  it('stores one validated snapshot in a transaction and advances the revision', async () => {
    const database = fakeDatabase()
    const result = await replaceImageAnnotations(database.pool, {
      userId,
      imageId,
      expectedRevision: 6,
      sourceSha256: digest,
      annotations: [validAnnotation],
    })

    expect(result).toEqual({ imageId, revision: 7, annotations: [validAnnotation] })
    expect(database.statements[0].sql).toBe('BEGIN')
    expect(database.statements.at(-1)?.sql).toBe('COMMIT')
    expect(database.statements.find(({ sql }) => sql.includes('FOR UPDATE OF i'))?.values).toEqual([imageId, userId])
    const insert = database.statements.find(({ sql }) => sql.includes('jsonb_to_recordset'))
    expect(insert?.values?.[3]).toBe(JSON.stringify([{
      id: validAnnotation.id,
      class_id: classId,
      x: 10,
      y: 20,
      width: 30,
      height: 40,
    }]))
    expect(database.statements.some(({ sql }) => sql.includes('UPDATE images SET annotation_revision'))).toBe(true)
    expect(database.client.release).toHaveBeenCalledOnce()
  })

  it('permits an empty replacement snapshot', async () => {
    const database = fakeDatabase()
    await expect(replaceImageAnnotations(database.pool, {
      userId, imageId, expectedRevision: 6, sourceSha256: digest, annotations: [],
    })).resolves.toMatchObject({ revision: 7, annotations: [] })
    expect(database.statements.find(({ sql }) => sql.includes('jsonb_to_recordset'))?.values?.[3]).toBe('[]')
  })

  it('hides images outside the actor workspace and rolls back', async () => {
    const database = fakeDatabase({ image: null })
    await expect(replaceImageAnnotations(database.pool, input())).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    })
    expect(database.statements.map(({ sql }) => sql)).toContain('ROLLBACK')
    expect(database.statements.some(({ sql }) => sql.includes('INSERT INTO annotation_revisions'))).toBe(false)
  })

  it('rejects read-only workspace roles and rolls back', async () => {
    const database = fakeDatabase({ role: 'reviewer' })
    await expect(replaceImageAnnotations(database.pool, input())).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    })
    expect(database.statements.map(({ sql }) => sql)).toContain('ROLLBACK')
  })

  it('rejects a source-image mismatch before creating a revision', async () => {
    const database = fakeDatabase({ sha256: 'b'.repeat(64) })
    await expect(replaceImageAnnotations(database.pool, input())).rejects.toMatchObject({
      status: 409,
      code: 'SOURCE_IMAGE_MISMATCH',
      currentRevision: 6,
    })
    expect(database.statements.some(({ sql }) => sql.includes('INSERT INTO annotation_revisions'))).toBe(false)
  })

  it('reports stale expected revisions without writing', async () => {
    const database = fakeDatabase({ revision: 7 })
    await expect(replaceImageAnnotations(database.pool, input())).rejects.toMatchObject({
      status: 409,
      code: 'REVISION_CONFLICT',
      currentRevision: 7,
    })
    expect(database.statements.some(({ sql }) => sql.includes('INSERT INTO annotation_revisions'))).toBe(false)
  })

  it('rejects invalid geometry or a class outside the active project classes', async () => {
    const database = fakeDatabase()
    await expect(replaceImageAnnotations(database.pool, {
      ...input(), annotations: [{ ...validAnnotation, x: 990, width: 20 }],
    })).rejects.toBeInstanceOf(AnnotationValidationError)
    await expect(replaceImageAnnotations(database.pool, {
      ...input(), annotations: [{ ...validAnnotation, classId: '50000000-0000-4000-8000-000000000005' }],
    })).rejects.toThrow('Class does not belong to this project')
  })

  it('rolls back every write if persistence fails partway through', async () => {
    const database = fakeDatabase({ failOn: 'INSERT INTO annotations' })
    await expect(replaceImageAnnotations(database.pool, input())).rejects.toThrow('synthetic persistence failure')
    expect(database.statements.map(({ sql }) => sql)).toContain('ROLLBACK')
    expect(database.statements.map(({ sql }) => sql)).not.toContain('COMMIT')
  })

  it('checks user and image UUIDs before connecting', async () => {
    const database = fakeDatabase()
    await expect(replaceImageAnnotations(database.pool, { ...input(), userId: 'untrusted' }))
      .rejects.toMatchObject({ path: 'userId' })
    expect(database.pool.connect).not.toHaveBeenCalled()
  })
})

describe('getImageAnnotations', () => {
  it('returns a consistent revision and annotation snapshot for a workspace member', async () => {
    const annotations = [validAnnotation]
    const query = vi.fn(async (_sql: string, _values?: unknown[]) => ({
      rows: [{ id: imageId, annotation_revision: 3, annotations }],
    }))
    const pool = { query } as unknown as Pool

    await expect(getImageAnnotations(pool, { userId, imageId })).resolves.toEqual({
      imageId,
      revision: 3,
      annotations,
    })
    expect(query.mock.calls[0]?.[1]).toEqual([imageId, userId])
    expect(query.mock.calls[0]?.[0]).toContain('LEFT JOIN annotations')
  })

  it('returns not found for an image outside the actor workspace', async () => {
    const pool = { query: vi.fn(async (_sql: string, _values?: unknown[]) => ({ rows: [] })) } as unknown as Pool
    await expect(getImageAnnotations(pool, { userId, imageId })).rejects.toBeInstanceOf(AnnotationServiceError)
  })
})

function input() {
  return { userId, imageId, expectedRevision: 6, sourceSha256: digest, annotations: [validAnnotation] }
}

function fakeDatabase(options: {
  image?: Record<string, unknown> | null
  role?: string
  sha256?: string
  revision?: number
  failOn?: string
} = {}) {
  const image = options.image === null ? null : {
    id: imageId,
    project_id: projectId,
    sha256: options.sha256 ?? digest,
    annotation_revision: options.revision ?? 6,
    width: 1000,
    height: 800,
    role: options.role ?? 'annotator',
    ...options.image,
  }
  const statements: Array<{ sql: string; values?: unknown[] }> = []
  const client = {
    async query(sql: string, values?: unknown[]) {
      const normalized = sql.replace(/\s+/g, ' ').trim()
      statements.push({ sql: normalized, values })
      if (options.failOn && normalized.includes(options.failOn)) throw new Error('synthetic persistence failure')
      if (normalized.includes('FOR UPDATE OF i')) return { rows: image ? [image] : [] }
      if (normalized.includes('FROM annotation_classes')) return { rows: [{ id: classId }] }
      return { rows: [] }
    },
    release: vi.fn(),
  }
  const pool = { connect: vi.fn(async () => client) } as unknown as Pool
  return { pool, client, statements }
}
