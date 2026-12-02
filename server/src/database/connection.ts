import pg from 'pg'
import type { FastifyBaseLogger } from 'fastify'
import type { ServerEnvironment } from '../config/environment.js'

const { Pool } = pg

export type DatabaseHealth = {
  check: () => Promise<void>
  close: () => Promise<void>
}

export function createPostgresPool(
  environment: ServerEnvironment,
  logger?: FastifyBaseLogger,
): pg.Pool {
  if (!environment.DATABASE_URL) throw new Error('DATABASE_URL is required to connect to PostgreSQL.')
  const pool = new Pool({
    connectionString: environment.DATABASE_URL,
    max: environment.DATABASE_POOL_MAX,
    connectionTimeoutMillis: 2_000,
    idleTimeoutMillis: 10_000,
    maxLifetimeSeconds: 300,
    application_name: 'image-annotation-api',
  })

  pool.on('error', (error: Error) => {
    logger?.error({ err: error }, 'Unexpected idle PostgreSQL client error')
  })

  return pool
}

export function createDatabaseConnection(
  environment: ServerEnvironment,
  logger?: FastifyBaseLogger,
): DatabaseHealth | null {
  if (!environment.DATABASE_URL) return null
  const pool = createPostgresPool(environment, logger)
  return createDatabaseHealth(pool)
}

export function createDatabaseHealth(pool: pg.Pool): DatabaseHealth {
  return {
    async check() {
      // Require session and identity schema before declaring configured auth routes ready.
      await pool.query('SELECT 1 FROM user_sessions LIMIT 0')
    },
    close: () => pool.end(),
  }
}
