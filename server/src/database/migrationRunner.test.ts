// @vitest-environment node
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'
import { MigrationError, runMigrations } from './migrationRunner.js'

const tempDirectories: string[] = []

afterEach(async () => {
  await Promise.all(tempDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('runMigrations', () => {
  it('applies a migration once and records a checksum', async () => {
    const directory = await migrationDirectory('SELECT 1;')
    const pool = fakePool()

    expect(await runMigrations(pool.value, directory)).toEqual(['0001_example.sql'])
    expect(await runMigrations(pool.value, directory)).toEqual([])
    expect(pool.client.statements.filter((sql) => sql === 'COMMIT')).toHaveLength(1)
    expect(pool.client.migrations.get('0001_example.sql')).toMatch(/^[a-f0-9]{64}$/)
  })

  it('refuses to apply a changed migration after it has run', async () => {
    const directory = await migrationDirectory('SELECT 1;')
    const pool = fakePool()
    await runMigrations(pool.value, directory)
    await writeFile(path.join(directory, '0001_example.sql'), 'SELECT 2;')

    await expect(runMigrations(pool.value, directory)).rejects.toThrow('Applied migration was modified')
  })

  it('rolls back a failed migration and does not record it', async () => {
    const directory = await migrationDirectory('BROKEN MIGRATION;')
    const pool = fakePool('BROKEN MIGRATION;')

    await expect(runMigrations(pool.value, directory)).rejects.toBeInstanceOf(MigrationError)
    expect(pool.client.statements).toContain('ROLLBACK')
    expect(pool.client.migrations.has('0001_example.sql')).toBe(false)
  })

  it('rejects filenames outside the ordered migration convention', async () => {
    const directory = await migrationDirectory('SELECT 1;', 'initial.sql')
    const pool = fakePool()

    await expect(runMigrations(pool.value, directory)).rejects.toThrow('Invalid migration filename')
    expect(pool.client.statements).not.toContain('BEGIN')
  })
})

async function migrationDirectory(sql: string, filename = '0001_example.sql') {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ias-migrations-'))
  tempDirectories.push(directory)
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, filename), sql)
  return directory
}

function fakePool(failOnSql?: string) {
  const client = {
    migrations: new Map<string, string>(),
    statements: [] as string[],
    async query(sql: string, values?: unknown[]) {
      client.statements.push(sql.trim())
      if (sql.includes('SELECT name, checksum FROM schema_migrations')) {
        return { rows: [...client.migrations].map(([name, checksum]) => ({ name, checksum })) }
      }
      if (sql.startsWith('INSERT INTO schema_migrations')) {
        client.migrations.set(String(values?.[0]), String(values?.[1]))
      }
      if (sql.trim() === failOnSql) throw new Error('synthetic migration failure')
      return { rows: [] }
    },
    release: vi.fn(),
  }
  const value = { connect: vi.fn(async () => client) } as unknown as Pool
  return { value, client }
}
