import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Pool } from 'pg'
import { AnnotationValidationError } from '../domain/annotationValidation.js'

const DEFAULT_TTL_SECONDS = 8 * 60 * 60
const MIN_TTL_SECONDS = 5 * 60
const MAX_TTL_SECONDS = 30 * 24 * 60 * 60
const OPAQUE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

export type CreatedSession = {
  sessionId: string
  userId: string
  sessionToken: string
  csrfToken: string
  expiresAt: string
}

export type AuthenticatedSession = {
  sessionId: string
  userId: string
  expiresAt: string
}

export type SessionProfile = {
  userId: string
  displayName: string
  memberships: Array<{ workspaceId: string; workspaceName: string; role: string }>
}

/**
 * Creates an opaque server session for an identity that has already been verified
 * by a trusted OIDC/provider adapter. The raw bearer and CSRF tokens are returned
 * once and are never stored in PostgreSQL.
 */
export async function createSession(
  pool: Pool,
  userId: string,
  ttlSeconds = DEFAULT_TTL_SECONDS,
  now = new Date(),
): Promise<CreatedSession> {
  assertUuid(userId, 'userId')
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < MIN_TTL_SECONDS || ttlSeconds > MAX_TTL_SECONDS) {
    throw new AnnotationValidationError(
      `Session lifetime must be between ${MIN_TTL_SECONDS} seconds and ${MAX_TTL_SECONDS} seconds.`,
      'ttlSeconds',
    )
  }
  if (!Number.isFinite(now.getTime())) throw new AnnotationValidationError('Invalid session creation time.', 'now')

  const sessionToken = randomBytes(32).toString('base64url')
  const csrfToken = randomBytes(32).toString('base64url')
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000)
  const result = await pool.query<{ id: string }>(`
    INSERT INTO user_sessions (user_id, session_token_hash, csrf_token_hash, created_at, expires_at)
    VALUES ($1, $2, $3, $4, $5)
    RETURNING id
  `, [userId, sha256(sessionToken), sha256(csrfToken), now, expiresAt])
  const row = result.rows[0]
  if (!row) throw new Error('Session could not be created.')

  return {
    sessionId: row.id,
    userId,
    sessionToken,
    csrfToken,
    expiresAt: expiresAt.toISOString(),
  }
}

/** Resolves a high-entropy opaque cookie token without storing or logging the token. */
export async function authenticateSession(
  pool: Pool,
  sessionToken: unknown,
  now = new Date(),
): Promise<AuthenticatedSession | null> {
  if (typeof sessionToken !== 'string' || !OPAQUE_TOKEN_PATTERN.test(sessionToken)) return null
  if (!Number.isFinite(now.getTime())) return null
  const result = await pool.query<{ sessionId: string; userId: string; expiresAt: Date }>(`
    SELECT id AS "sessionId", user_id AS "userId", expires_at AS "expiresAt"
    FROM user_sessions
    WHERE session_token_hash = $1 AND revoked_at IS NULL AND expires_at > $2
    LIMIT 1
  `, [sha256(sessionToken), now])
  const row = result.rows[0]
  if (!row) return null
  return { sessionId: row.sessionId, userId: row.userId, expiresAt: row.expiresAt.toISOString() }
}

/** Checks a per-session CSRF token against its stored digest and current session state. */
export async function verifySessionCsrfToken(
  pool: Pool,
  sessionId: string,
  csrfToken: unknown,
  now = new Date(),
): Promise<boolean> {
  assertUuid(sessionId, 'sessionId')
  if (typeof csrfToken !== 'string' || !OPAQUE_TOKEN_PATTERN.test(csrfToken)) return false
  if (!Number.isFinite(now.getTime())) return false
  const result = await pool.query<{ csrf_token_hash: string }>(`
    SELECT csrf_token_hash
    FROM user_sessions
    WHERE id = $1 AND revoked_at IS NULL AND expires_at > $2
    LIMIT 1
  `, [sessionId, now])
  const expectedHex = result.rows[0]?.csrf_token_hash.trim()
  if (!expectedHex || !/^[0-9a-f]{64}$/.test(expectedHex)) return false
  const actual = Buffer.from(sha256(csrfToken), 'hex')
  const expected = Buffer.from(expectedHex, 'hex')
  return timingSafeEqual(actual, expected)
}

/** Revokes one active session; repeated revocation is harmless and returns false. */
export async function revokeSession(
  pool: Pool,
  sessionId: string,
  userId: string,
  now = new Date(),
): Promise<boolean> {
  assertUuid(sessionId, 'sessionId')
  assertUuid(userId, 'userId')
  if (!Number.isFinite(now.getTime())) throw new AnnotationValidationError('Invalid revocation time.', 'now')
  const result = await pool.query(
    'UPDATE user_sessions SET revoked_at = $3 WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL',
    [sessionId, userId, now],
  )
  return result.rowCount === 1
}

/** Returns the authenticated user's workspace memberships without accepting client scope. */
export async function getSessionProfile(pool: Pool, userId: string): Promise<SessionProfile | null> {
  assertUuid(userId, 'userId')
  const result = await pool.query<SessionProfile>(`
    SELECT u.id AS "userId", u.display_name AS "displayName",
      COALESCE(
        jsonb_agg(jsonb_build_object(
          'workspaceId', w.id,
          'workspaceName', w.name,
          'role', wm.role
        ) ORDER BY w.name) FILTER (WHERE w.id IS NOT NULL),
        '[]'::jsonb
      ) AS memberships
    FROM users AS u
    LEFT JOIN workspace_members AS wm ON wm.user_id = u.id
    LEFT JOIN workspaces AS w ON w.id = wm.workspace_id
    WHERE u.id = $1
    GROUP BY u.id
  `, [userId])
  return result.rows[0] ?? null
}

/** Builds a host-only SameSite=Lax cookie; secure mode uses the __Host- prefix. */
export function buildSessionCookie(
  sessionToken: string,
  options: { secure: boolean; maxAgeSeconds?: number },
): string {
  if (!OPAQUE_TOKEN_PATTERN.test(sessionToken)) throw new AnnotationValidationError('Invalid session token.', 'sessionToken')
  const maxAgeSeconds = options.maxAgeSeconds ?? DEFAULT_TTL_SECONDS
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 0 || maxAgeSeconds > MAX_TTL_SECONDS) {
    throw new AnnotationValidationError('Invalid cookie max age.', 'maxAgeSeconds')
  }
  const name = options.secure ? '__Host-ias_session' : 'ias_session'
  const secure = options.secure ? '; Secure' : ''
  return `${name}=${sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`
}

export function buildClearedSessionCookie(secure: boolean): string {
  const name = secure ? '__Host-ias_session' : 'ias_session'
  const secureAttribute = secure ? '; Secure' : ''
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttribute}`
}

/** Browser-readable CSRF cookie; its value must also be sent in `x-csrf-token`. */
export function buildCsrfCookie(
  csrfToken: string,
  options: { secure: boolean; maxAgeSeconds?: number },
): string {
  if (!OPAQUE_TOKEN_PATTERN.test(csrfToken)) throw new AnnotationValidationError('Invalid CSRF token.', 'csrfToken')
  const maxAgeSeconds = options.maxAgeSeconds ?? DEFAULT_TTL_SECONDS
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 0 || maxAgeSeconds > MAX_TTL_SECONDS) {
    throw new AnnotationValidationError('Invalid CSRF cookie max age.', 'maxAgeSeconds')
  }
  const name = options.secure ? '__Host-ias_csrf' : 'ias_csrf'
  const secure = options.secure ? '; Secure' : ''
  return `${name}=${csrfToken}; Path=/; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`
}

export function buildClearedCsrfCookie(secure: boolean): string {
  const name = secure ? '__Host-ias_csrf' : 'ias_csrf'
  const secureAttribute = secure ? '; Secure' : ''
  return `${name}=; Path=/; SameSite=Strict; Max-Age=0${secureAttribute}`
}

/** Reject ambiguous duplicate cookies and tokens with non-base64url characters. */
export function readSessionCookie(cookieHeader: string | undefined, secure: boolean): string | null {
  if (!cookieHeader) return null
  const cookieName = secure ? '__Host-ias_session' : 'ias_session'
  const matches = cookieHeader.split(';').map((part) => part.trim()).filter((part) => part.startsWith(`${cookieName}=`))
  if (matches.length !== 1) return null
  const value = matches[0]?.slice(cookieName.length + 1)
  return value && OPAQUE_TOKEN_PATTERN.test(value) ? value : null
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function assertUuid(value: string, path: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new AnnotationValidationError('Must be a UUID.', path)
  }
}
