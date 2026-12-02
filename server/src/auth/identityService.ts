import type { Pool } from 'pg'
import { AnnotationValidationError } from '../domain/annotationValidation.js'

/** Claims must come from a provider adapter that has already verified the OIDC token. */
export type VerifiedExternalIdentity = {
  issuer: string
  subject: string
  displayName: string
  email?: string | null
  emailVerified: boolean
}

export type InternalIdentity = {
  userId: string
  displayName: string
  created: boolean
}

/**
 * Idempotently maps a verified OIDC issuer/subject pair to an internal user.
 * Email is profile metadata only and is never used to merge or locate accounts.
 */
export async function resolveVerifiedIdentity(
  pool: Pool,
  identity: VerifiedExternalIdentity,
): Promise<InternalIdentity> {
  const issuer = validateIssuer(identity.issuer)
  const subject = validateSubject(identity.subject)
  const displayName = validateDisplayName(identity.displayName)
  const email = validateEmail(identity.email)
  if (typeof identity.emailVerified !== 'boolean') {
    throw new AnnotationValidationError('Email verification state must be boolean.', 'emailVerified')
  }
  if (identity.emailVerified && !email) {
    throw new AnnotationValidationError('A verified email address must be present.', 'email')
  }

  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true

    // Collisions only serialize unrelated logins; unique identity constraints remain authoritative.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
      [issuer, subject],
    )
    const existing = await client.query<{ id: string; display_name: string }>(`
      SELECT u.id, u.display_name
      FROM identity_links AS link
      JOIN users AS u ON u.id = link.user_id
      WHERE link.issuer = $1 AND link.subject = $2
      FOR UPDATE OF u
    `, [issuer, subject])
    const existingUser = existing.rows[0]

    if (existingUser) {
      await client.query(`
        UPDATE identity_links
        SET email = $3, email_verified = $4
        WHERE issuer = $1 AND subject = $2
      `, [issuer, subject, email, identity.emailVerified])
      await client.query('COMMIT')
      transactionOpen = false
      return { userId: existingUser.id, displayName: existingUser.display_name, created: false }
    }

    const created = await client.query<{ id: string; display_name: string }>(
      'INSERT INTO users (display_name) VALUES ($1) RETURNING id, display_name',
      [displayName],
    )
    const user = created.rows[0]
    if (!user) throw new Error('Internal user could not be created.')
    await client.query(`
      INSERT INTO identity_links (issuer, subject, user_id, email, email_verified)
      VALUES ($1, $2, $3, $4, $5)
    `, [issuer, subject, user.id, email, identity.emailVerified])
    await client.query('COMMIT')
    transactionOpen = false
    return { userId: user.id, displayName: user.display_name, created: true }
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

function validateIssuer(value: string): string {
  if (typeof value !== 'string' || value.length > 2048) {
    throw new AnnotationValidationError('Issuer must be an HTTPS URL no longer than 2048 characters.', 'issuer')
  }
  try {
    const issuer = new URL(value)
    if (issuer.protocol !== 'https:' || issuer.username || issuer.password || issuer.search || issuer.hash || issuer.origin === 'null') {
      throw new Error('invalid issuer')
    }
    return value
  } catch {
    throw new AnnotationValidationError('Issuer must be an HTTPS URL.', 'issuer')
  }
}

function validateSubject(value: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 255) {
    throw new AnnotationValidationError('Subject must be a non-empty string up to 255 characters.', 'subject')
  }
  return value
}

function validateDisplayName(value: string): string {
  if (typeof value !== 'string' || value.trim().length < 1 || value.trim().length > 120) {
    throw new AnnotationValidationError('Display name must be 1–120 characters.', 'displayName')
  }
  return value.trim()
}

function validateEmail(value: string | null | undefined): string | null {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || value.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw new AnnotationValidationError('Email address is invalid.', 'email')
  }
  return value
}
