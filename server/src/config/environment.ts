import { z } from 'zod'

const EnvironmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  DATABASE_URL: z.string().url().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  PUBLIC_ORIGIN: z.string().url().optional(),
  OIDC_ISSUER_URL: z.string().url().optional(),
  OIDC_CLIENT_ID: z.string().trim().min(1).optional(),
  OIDC_CLIENT_SECRET: z.string().min(1).optional(),
  OIDC_REDIRECT_URI: z.string().url().optional(),
  OIDC_STATE_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
  IMAGE_STORAGE_DIR: z.string().trim().min(1).optional(),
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
  const oidcFields = [
    value.PUBLIC_ORIGIN,
    value.OIDC_ISSUER_URL,
    value.OIDC_CLIENT_ID,
    value.OIDC_CLIENT_SECRET,
    value.OIDC_REDIRECT_URI,
    value.OIDC_STATE_ENCRYPTION_KEY,
  ]
  const hasAnyOidcField = oidcFields.some((field) => field !== undefined)
  const hasCompleteOidcConfig = oidcFields.every((field) => field !== undefined)
  if (hasCompleteOidcConfig && !value.DATABASE_URL) {
    context.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'is required when OIDC is configured' })
  }
  if (hasCompleteOidcConfig && !value.IMAGE_STORAGE_DIR) {
    context.addIssue({ code: 'custom', path: ['IMAGE_STORAGE_DIR'], message: 'is required when authenticated image routes are configured' })
  }
  if (value.IMAGE_STORAGE_DIR && !isAbsolutePath(value.IMAGE_STORAGE_DIR)) {
    context.addIssue({ code: 'custom', path: ['IMAGE_STORAGE_DIR'], message: 'must be an absolute private storage path' })
  }
  if ((value.NODE_ENV === 'production' || hasAnyOidcField) && !hasCompleteOidcConfig) {
    for (const [field, configured] of [
      ['PUBLIC_ORIGIN', value.PUBLIC_ORIGIN],
      ['OIDC_ISSUER_URL', value.OIDC_ISSUER_URL],
      ['OIDC_CLIENT_ID', value.OIDC_CLIENT_ID],
      ['OIDC_CLIENT_SECRET', value.OIDC_CLIENT_SECRET],
      ['OIDC_REDIRECT_URI', value.OIDC_REDIRECT_URI],
      ['OIDC_STATE_ENCRYPTION_KEY', value.OIDC_STATE_ENCRYPTION_KEY],
    ] as const) {
      if (!configured) context.addIssue({ code: 'custom', path: [field], message: 'is required with OIDC configuration' })
    }
  }
  if (value.PUBLIC_ORIGIN) {
    const publicOrigin = new URL(value.PUBLIC_ORIGIN)
    if (publicOrigin.origin !== value.PUBLIC_ORIGIN || publicOrigin.pathname !== '/' || publicOrigin.search || publicOrigin.hash) {
      context.addIssue({ code: 'custom', path: ['PUBLIC_ORIGIN'], message: 'must contain only scheme, host, and optional port' })
    }
    if (value.NODE_ENV === 'production' && publicOrigin.protocol !== 'https:') {
      context.addIssue({ code: 'custom', path: ['PUBLIC_ORIGIN'], message: 'must use HTTPS in production' })
    }
  }
  if (value.OIDC_ISSUER_URL) {
    const issuerUrl = new URL(value.OIDC_ISSUER_URL)
    if (
      issuerUrl.protocol !== 'https:'
      || issuerUrl.username
      || issuerUrl.password
      || issuerUrl.search
      || issuerUrl.hash
    ) {
      context.addIssue({ code: 'custom', path: ['OIDC_ISSUER_URL'], message: 'must be an HTTPS issuer URL without credentials, query, or fragment' })
    }
  }
  if (value.OIDC_REDIRECT_URI && value.PUBLIC_ORIGIN) {
    const redirectUri = new URL(value.OIDC_REDIRECT_URI)
    if (redirectUri.origin !== value.PUBLIC_ORIGIN || redirectUri.username || redirectUri.password || redirectUri.search || redirectUri.hash) {
      context.addIssue({ code: 'custom', path: ['OIDC_REDIRECT_URI'], message: 'must be a path on PUBLIC_ORIGIN without query or fragment' })
    }
    if (redirectUri.pathname !== '/api/v1/auth/callback') {
      context.addIssue({ code: 'custom', path: ['OIDC_REDIRECT_URI'], message: 'must use the implemented /api/v1/auth/callback path' })
    }
  }
})

function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value)
}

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
