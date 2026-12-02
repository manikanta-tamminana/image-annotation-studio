import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { OidcLoginTransaction } from './openIdProvider.js'

const FLOW_COOKIE_TTL_SECONDS = 10 * 60
const OIDC_STATE_PATTERN = /^[A-Za-z0-9_-]{32,128}$/
const OIDC_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/

/** Encrypts per-browser OIDC state/nonce/PKCE data in an authenticated HttpOnly cookie. */
export function sealOidcTransaction(
  transaction: OidcLoginTransaction,
  encryptionKeyHex: string,
): string {
  assertKey(encryptionKeyHex)
  const key = Buffer.from(encryptionKeyHex, 'hex')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(transaction), 'utf8'),
    cipher.final(),
  ])
  const tag = cipher.getAuthTag()
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`
}

/** Returns null for tampered, expired, malformed, or invalidly-bound state cookies. */
export function unsealOidcTransaction(
  cookieValue: string,
  encryptionKeyHex: string,
  now = Date.now(),
): OidcLoginTransaction | null {
  try {
    assertKey(encryptionKeyHex)
    if (cookieValue.length > 2048) return null
    const [ivPart, tagPart, encryptedPart, extra] = cookieValue.split('.')
    if (!ivPart || !tagPart || !encryptedPart || extra) return null
    const iv = Buffer.from(ivPart, 'base64url')
    const tag = Buffer.from(tagPart, 'base64url')
    const encrypted = Buffer.from(encryptedPart, 'base64url')
    if (iv.length !== 12 || tag.length !== 16 || encrypted.length === 0) return null
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(encryptionKeyHex, 'hex'), iv)
    decipher.setAuthTag(tag)
    const plaintext = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
    const value = JSON.parse(plaintext) as Partial<OidcLoginTransaction>
    if (
      typeof value.state !== 'string' || !OIDC_STATE_PATTERN.test(value.state)
      || typeof value.nonce !== 'string' || !OIDC_STATE_PATTERN.test(value.nonce)
      || typeof value.codeVerifier !== 'string' || !OIDC_VERIFIER_PATTERN.test(value.codeVerifier)
      || typeof value.createdAt !== 'number' || !Number.isSafeInteger(value.createdAt)
      || value.createdAt > now + 30_000 || now - value.createdAt > FLOW_COOKIE_TTL_SECONDS * 1000
    ) return null
    return value as OidcLoginTransaction
  } catch {
    return null
  }
}

export function buildOidcFlowCookie(value: string, secure: boolean): string {
  const name = secure ? '__Host-ias_oidc_flow' : 'ias_oidc_flow'
  const secureAttribute = secure ? '; Secure' : ''
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${FLOW_COOKIE_TTL_SECONDS}${secureAttribute}`
}

export function buildClearedOidcFlowCookie(secure: boolean): string {
  const name = secure ? '__Host-ias_oidc_flow' : 'ias_oidc_flow'
  const secureAttribute = secure ? '; Secure' : ''
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttribute}`
}

export function readOidcFlowCookie(cookieHeader: string | undefined, secure: boolean): string | null {
  if (!cookieHeader) return null
  const name = secure ? '__Host-ias_oidc_flow' : 'ias_oidc_flow'
  const matches = cookieHeader.split(';').map((part) => part.trim()).filter((part) => part.startsWith(`${name}=`))
  if (matches.length !== 1) return null
  const value = matches[0]?.slice(name.length + 1)
  return value && /^[A-Za-z0-9_.-]+$/.test(value) ? value : null
}

function assertKey(value: string): void {
  if (!/^[0-9a-fA-F]{64}$/.test(value)) throw new Error('OIDC state encryption key must be 32 bytes in hexadecimal.')
}
