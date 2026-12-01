import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { parseEnvironment } from '../config/environment.js'
import { createPostgresPool } from './connection.js'
import { runMigrations } from './migrationRunner.js'

async function main() {
  const environment = parseEnvironment(process.env)
  if (!environment.DATABASE_URL) {
    throw new Error('DATABASE_URL is required to run migrations.')
  }

  const pool = createPostgresPool(environment)
  const migrationsDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations')
  try {
    const applied = await runMigrations(pool, migrationsDirectory)
    if (applied.length === 0) {
      console.info('Database schema is current.')
    } else {
      console.info(`Applied ${applied.length} migration${applied.length === 1 ? '' : 's'}: ${applied.join(', ')}`)
    }
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  const errorName = error instanceof Error ? error.name : 'UnknownError'
  const errorMessage = error instanceof Error ? error.message : 'Unexpected failure'
  console.error(`Database migration failed (${errorName}): ${errorMessage}`)
  process.exitCode = 1
})
