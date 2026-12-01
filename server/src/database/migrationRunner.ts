import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'

const MIGRATION_LOCK_KEY = '5297024434446940740'
const MIGRATION_NAME_PATTERN = /^\d{4}_[a-z0-9_]+\.sql$/

type AppliedMigration = { name: string; checksum: string }

export class MigrationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'MigrationError'
  }
}

/** Applies ordered SQL migrations once, serializing concurrent deploys and recording checksums. */
export async function runMigrations(pool: Pool, migrationsDirectory: string): Promise<string[]> {
  const client = await pool.connect()
  let hasLock = false
  try {
    await client.query('SELECT pg_advisory_lock($1::bigint)', [MIGRATION_LOCK_KEY])
    hasLock = true

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `)

    const files = (await readdir(migrationsDirectory, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
      .map((entry) => entry.name)
      .sort()

    for (const filename of files) {
      if (!MIGRATION_NAME_PATTERN.test(filename)) {
        throw new MigrationError(`Invalid migration filename: ${filename}`)
      }
    }

    const rows = await client.query<AppliedMigration>(
      'SELECT name, checksum FROM schema_migrations ORDER BY name',
    )
    const applied = new Map(rows.rows.map((row) => [row.name, row.checksum]))
    const available = new Set(files)
    const missingFiles = [...applied.keys()].filter((name) => !available.has(name))
    if (missingFiles.length > 0) {
      throw new MigrationError(`Applied migration file is missing: ${missingFiles[0]}`)
    }

    const newlyApplied: string[] = []
    for (const filename of files) {
      const filePath = path.join(migrationsDirectory, filename)
      const sql = await readFile(filePath, 'utf8')
      const checksum = createHash('sha256').update(sql).digest('hex')
      const existingChecksum = applied.get(filename)

      if (existingChecksum && existingChecksum !== checksum) {
        throw new MigrationError(`Applied migration was modified: ${filename}`)
      }
      if (existingChecksum) continue

      await client.query('BEGIN')
      try {
        // No query parameters are supplied, so node-postgres sends this SQL as one simple query.
        await client.query(sql)
        await client.query(
          'INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)',
          [filename, checksum],
        )
        await client.query('COMMIT')
        newlyApplied.push(filename)
      } catch (cause) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw new MigrationError(`Migration failed: ${filename}`, { cause })
      }
    }

    return newlyApplied
  } finally {
    if (hasLock) {
      await client.query('SELECT pg_advisory_unlock($1::bigint)', [MIGRATION_LOCK_KEY]).catch(() => undefined)
    }
    client.release()
  }
}
