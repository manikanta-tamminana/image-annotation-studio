import { buildApp } from './app.js'
import { parseEnvironment } from './config/environment.js'
import { createDatabaseHealth, createPostgresPool } from './database/connection.js'
import { createCookieSessionAdapter } from './auth/cookieSessionAdapter.js'
import { createOpenIdProvider, type OidcProvider } from './auth/openIdProvider.js'
import { getImageAnnotations, replaceImageAnnotations } from './domain/annotationService.js'
import { createPostgresSessionRoutes } from './routes/sessionRoutes.js'
import { createPostgresResourceRoutes } from './routes/resourceRoutes.js'
import { createPostgresImageRoutes } from './routes/imageRoutes.js'

const environment = parseEnvironment(process.env)
const pool = environment.DATABASE_URL ? createPostgresPool(environment) : null
const database = pool ? createDatabaseHealth(pool) : null

let appOptions: Parameters<typeof buildApp>[0] = { database }
if (
  pool
  && environment.PUBLIC_ORIGIN
  && environment.OIDC_ISSUER_URL
  && environment.OIDC_CLIENT_ID
  && environment.OIDC_CLIENT_SECRET
  && environment.OIDC_REDIRECT_URI
  && environment.OIDC_STATE_ENCRYPTION_KEY
) {
  // Do not expose authenticated routes unless the session/identity migration has been applied.
  try {
    await pool.query('SELECT 1 FROM user_sessions LIMIT 0')
  } catch (error) {
    await pool.end()
    throw error
  }
  const settings = {
    issuerUrl: environment.OIDC_ISSUER_URL,
    clientId: environment.OIDC_CLIENT_ID,
    clientSecret: environment.OIDC_CLIENT_SECRET,
    redirectUri: environment.OIDC_REDIRECT_URI,
  }
  let provider: OidcProvider
  try {
    provider = await createOpenIdProvider(settings)
  } catch (error) {
    await pool.end()
    throw error
  }
  const secureCookies = environment.NODE_ENV === 'production'
  const cookieAdapter = createCookieSessionAdapter(pool, {
    secure: secureCookies,
    publicOrigin: environment.PUBLIC_ORIGIN,
  })
  appOptions = {
    database,
    oidcRoutes: {
      pool,
      provider,
      publicOrigin: environment.PUBLIC_ORIGIN,
      redirectUri: environment.OIDC_REDIRECT_URI,
      stateEncryptionKey: environment.OIDC_STATE_ENCRYPTION_KEY,
      secureCookies,
    },
    sessionRoutes: createPostgresSessionRoutes(pool, cookieAdapter, secureCookies),
    resourceRoutes: createPostgresResourceRoutes(pool, cookieAdapter),
    imageRoutes: createPostgresImageRoutes(pool, cookieAdapter, environment.OBJECT_STORAGE_BUCKET && environment.OBJECT_STORAGE_REGION
      ? {
          bucket: environment.OBJECT_STORAGE_BUCKET,
          region: environment.OBJECT_STORAGE_REGION,
          ...(environment.OBJECT_STORAGE_ENDPOINT ? { endpoint: environment.OBJECT_STORAGE_ENDPOINT } : {}),
          ...(environment.OBJECT_STORAGE_FORCE_PATH_STYLE ? { forcePathStyle: environment.OBJECT_STORAGE_FORCE_PATH_STYLE === 'true' } : {}),
        }
      : { directory: environment.IMAGE_STORAGE_DIR as string }),
    annotationRoutes: {
      ...cookieAdapter,
      service: {
        get: (actor, imageId) => getImageAnnotations(pool, { userId: actor.userId, imageId }),
        replace: (input) => replaceImageAnnotations(pool, input),
      },
    },
  }
}

const app = buildApp(appOptions)

try {
  const address = await app.listen({ port: environment.PORT, host: environment.HOST })
  app.log.info({ address }, 'Image Annotation API listening')
} catch (error) {
  app.log.error({ err: error }, 'API startup failed')
  await app.close()
  process.exitCode = 1
}

let closing = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (closing) return
    closing = true
    void app.close().catch((error: unknown) => {
      app.log.error({ err: error }, 'API shutdown failed')
      process.exitCode = 1
    })
  })
}
