import { buildApp } from './app.js'
import { parseEnvironment } from './config/environment.js'
import { createDatabaseConnection } from './database/connection.js'

const environment = parseEnvironment(process.env)
const database = createDatabaseConnection(environment)
const app = buildApp({ database })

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
