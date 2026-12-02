import { describe, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'
import { resolveVerifiedIdentity, type VerifiedExternalIdentity } from './identityService.js'

const identity: VerifiedExternalIdentity = {
  issuer: 'https://login.example.test/',
  subject: 'pairwise-subject-123',
  displayName: '  Annotator One  ',
  email: 'person@example.test',
  emailVerified: true,
}

describe('resolveVerifiedIdentity', () => {
  it('creates an internal user and links the verified issuer/subject atomically', async () => {
    const database = fakePool()
    const result = await resolveVerifiedIdentity(database.pool, identity)

    expect(result).toEqual({ userId: 'new-user-id', displayName: 'Annotator One', created: true })
    expect(database.statements[0]?.sql).toBe('BEGIN')
    expect(database.statements[1]).toMatchObject({
      sql: 'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
      values: ['https://login.example.test/', 'pairwise-subject-123'],
    })
    expect(database.statements.find(({ sql }) => sql.includes('INSERT INTO users'))?.values).toEqual(['Annotator One'])
    expect(database.statements.find(({ sql }) => sql.includes('INSERT INTO identity_links'))?.values).toEqual([
      'https://login.example.test/',
      'pairwise-subject-123',
      'new-user-id',
      'person@example.test',
      true,
    ])
    expect(database.statements.at(-1)?.sql).toBe('COMMIT')
  })

  it('updates metadata for an existing exact issuer/subject and never searches by email', async () => {
    const database = fakePool({ existing: { id: 'existing-user', display_name: 'Chosen name' } })
    await expect(resolveVerifiedIdentity(database.pool, identity)).resolves.toEqual({
      userId: 'existing-user',
      displayName: 'Chosen name',
      created: false,
    })
    const lookup = database.statements.find(({ sql }) => sql.includes('FROM identity_links'))
    expect(lookup?.sql).toContain('WHERE link.issuer = $1 AND link.subject = $2')
    expect(lookup?.sql).not.toContain('email')
    expect(database.statements.some(({ sql }) => sql.includes('INSERT INTO users'))).toBe(false)
  })

  it('does not merge accounts that share an email address', async () => {
    const database = fakePool()
    await resolveVerifiedIdentity(database.pool, { ...identity, issuer: 'https://other.example.test', subject: 'different-subject' })
    expect(database.statements.some(({ sql }) => sql.includes('WHERE link.issuer = $1 AND link.subject = $2'))).toBe(true)
    expect(database.statements.some(({ sql }) => sql.includes('email ='))).toBe(false)
    expect(database.statements.some(({ sql }) => sql.includes('INSERT INTO users'))).toBe(true)
  })

  it.each([
    [{ ...identity, issuer: 'http://insecure.example.test' }, 'issuer'],
    [{ ...identity, subject: '' }, 'subject'],
    [{ ...identity, displayName: ' ' }, 'displayName'],
    [{ ...identity, email: 'invalid' }, 'email'],
    [{ ...identity, email: null, emailVerified: true }, 'email'],
  ])('rejects malformed verified claims before database access', async (candidate, path) => {
    const database = fakePool()
    await expect(resolveVerifiedIdentity(database.pool, candidate as VerifiedExternalIdentity))
      .rejects.toMatchObject({ path })
    expect(database.pool.connect).not.toHaveBeenCalled()
  })

  it('rolls back the user row if identity linking fails', async () => {
    const database = fakePool({ failOn: 'INSERT INTO identity_links' })
    await expect(resolveVerifiedIdentity(database.pool, identity)).rejects.toThrow('synthetic identity failure')
    expect(database.statements.map(({ sql }) => sql)).toContain('ROLLBACK')
    expect(database.statements.map(({ sql }) => sql)).not.toContain('COMMIT')
  })
})

function fakePool(options: {
  existing?: { id: string; display_name: string }
  failOn?: string
} = {}) {
  const statements: Array<{ sql: string; values?: unknown[] }> = []
  const client = {
    async query(sql: string, values?: unknown[]) {
      const normalized = sql.replace(/\s+/g, ' ').trim()
      statements.push({ sql: normalized, values })
      if (options.failOn && normalized.includes(options.failOn)) throw new Error('synthetic identity failure')
      if (normalized.includes('FROM identity_links')) return { rows: options.existing ? [options.existing] : [] }
      if (normalized.includes('INSERT INTO users')) return { rows: [{ id: 'new-user-id', display_name: 'Annotator One' }] }
      return { rows: [] }
    },
    release: vi.fn(),
  }
  return {
    pool: { connect: vi.fn(async () => client) } as unknown as Pool,
    statements,
  }
}
