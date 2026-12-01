import { z } from 'zod'

const EnvironmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  DATABASE_URL: z.string().url().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
}).superRefine((value, context) => {
  if (value.NODE_ENV === 'production' && !value.DATABASE_URL) {
    context.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'is required in production' })
  }
  if (value.DATABASE_URL) {
    const protocol = new URL(value.DATABASE_URL).protocol
    if (protocol !== 'postgres:' && protocol !== 'postgresql:') {
      context.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'must use a PostgreSQL URL' })
    }
  }
})

export type ServerEnvironment = z.infer<typeof EnvironmentSchema>

export function parseEnvironment(environment: NodeJS.ProcessEnv): ServerEnvironment {
  const result = EnvironmentSchema.safeParse(environment)
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'environment'} ${issue.message}`)
      .join('; ')
    // Do not include raw environment values in configuration errors.
    throw new Error(`Invalid server configuration: ${details}`)
  }
  return result.data
}
