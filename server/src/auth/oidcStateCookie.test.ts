import { describe, expect, it } from 'vitest'
import { createOidcLoginTransaction } from './openIdProvider.js'
import {
  buildClearedOidcFlowCookie,
  buildOidcFlowCookie,
  readOidcFlowCookie,
  sealOidcTransaction,
  unsealOidcTransaction,
} from './oidcStateCookie.js'

const key = 'a'.repeat(64)

describe('encrypted OIDC transaction cookie', () => {
  it('round-trips per-browser state, nonce, and PKCE verifier', () => {
    const transaction = createOidcLoginTransaction(1_000_000)
    const encrypted = sealOidcTransaction(transaction, key)

    expect(encrypted).not.toContain(transaction.state)
    expect(encrypted).not.toContain(transaction.nonce)
    expect(encrypted).not.toContain(transaction.codeVerifier)
    expect(unsealOidcTransaction(encrypted, key, 1_000_000)).toEqual(transaction)
  })

  it('rejects tampering, the wrong key, expiration, and future-dated cookies', () => {
    const transaction = createOidcLoginTransaction(1_000_000)
    const encrypted = sealOidcTransaction(transaction, key)
    const [iv, tag, ciphertext] = encrypted.split('.')
    const index = Math.floor((ciphertext?.length ?? 0) / 2)
    const changed = ciphertext?.[index] === 'A' ? 'B' : 'A'
    const tampered = `${iv}.${tag}.${ciphertext?.slice(0, index)}${changed}${ciphertext?.slice(index + 1)}`

    expect(unsealOidcTransaction(tampered, key, 1_000_001)).toBeNull()
    expect(unsealOidcTransaction(encrypted, 'b'.repeat(64), 1_000_001)).toBeNull()
    expect(unsealOidcTransaction(encrypted, key, 1_601_000)).toBeNull()
    expect(unsealOidcTransaction(encrypted, key, 900_000)).toBeNull()
  })

  it('uses HttpOnly Lax flow cookies and rejects duplicate names', () => {
    const value = sealOidcTransaction(createOidcLoginTransaction(), key)
    const cookie = buildOidcFlowCookie(value, true)
    expect(cookie).toContain('__Host-ias_oidc_flow=')
    expect(cookie).toContain('; Path=/; HttpOnly; SameSite=Lax; Max-Age=600; Secure')
    expect(readOidcFlowCookie(cookie.split(';')[0], true)).toBe(value)
    expect(readOidcFlowCookie(`__Host-ias_oidc_flow=${value}; __Host-ias_oidc_flow=${value}`, true)).toBeNull()
    expect(buildClearedOidcFlowCookie(true)).toContain('Max-Age=0; Secure')
  })
})
