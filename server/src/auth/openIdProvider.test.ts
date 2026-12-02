import { createSign, generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  ClientSecretBasic,
  Configuration,
  customFetch,
  type CustomFetch,
} from 'openid-client'
import {
  createOidcLoginTransaction,
  createOpenIdProviderFromConfiguration,
} from './openIdProvider.js'

const issuerUrl = 'https://issuer.example.test'
const clientId = 'studio-client'
const redirectUri = 'https://studio.example.test/api/v1/auth/callback'
const clientSecret = 'test-only-secret'

describe('OpenID Connect provider adapter', () => {
  it('builds an authorization-code request with S256 PKCE, state, nonce, and required scopes', async () => {
    const provider = createProvider()
    const transaction = createOidcLoginTransaction()
    const url = await provider.createAuthorizationUrl(transaction)

    expect(url.origin).toBe(issuerUrl)
    expect(url.pathname).toBe('/authorize')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toBe('openid profile email')
    expect(url.searchParams.get('state')).toBe(transaction.state)
    expect(url.searchParams.get('nonce')).toBe(transaction.nonce)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('uses openid-client to verify the code, PKCE verifier, nonce, issuer and audience', async () => {
    const provider = createProvider()
    const transaction = {
      state: 'state'.repeat(9).slice(0, 43),
      nonce: 'nonce'.repeat(9).slice(0, 43),
      codeVerifier: 'v'.repeat(64),
      createdAt: Date.now(),
    }
    const callback = new URL(`${redirectUri}?code=mock-code&state=${transaction.state}`)

    await expect(provider.verifyAuthorizationResponse(callback, transaction)).resolves.toMatchObject({
      issuer: issuerUrl,
      subject: 'verified-subject',
      displayName: 'Verified Annotator',
      email: 'annotator@example.test',
      emailVerified: true,
    })
  })

  it('rejects a callback with a mismatched nonce', async () => {
    const provider = createProvider({ nonce: 'wrong-nonce' })
    const transaction = {
      state: 'state'.repeat(9).slice(0, 43),
      nonce: 'expected-nonce',
      codeVerifier: 'v'.repeat(64),
      createdAt: Date.now(),
    }
    const callback = new URL(`${redirectUri}?code=mock-code&state=${transaction.state}`)

    await expect(provider.verifyAuthorizationResponse(callback, transaction)).rejects.toThrow()
  })

  it('rejects an ID token whose audience does not identify this client', async () => {
    const provider = createProvider({ audience: 'another-client' })
    const transaction = {
      state: 'state'.repeat(9).slice(0, 43),
      nonce: 'nonce'.repeat(9).slice(0, 43),
      codeVerifier: 'v'.repeat(64),
      createdAt: Date.now(),
    }
    const callback = new URL(`${redirectUri}?code=mock-code&state=${transaction.state}`)

    await expect(provider.verifyAuthorizationResponse(callback, transaction)).rejects.toThrow()
  })
})

function createProvider(options: { nonce?: string; audience?: string } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const publicJwk = publicKey.export({ format: 'jwk' })
  const keyId = 'mock-signing-key'
  const now = Math.floor(Date.now() / 1000)
  const idToken = signJwt({
    iss: issuerUrl,
    sub: 'verified-subject',
    aud: options.audience ?? clientId,
    iat: now,
    exp: now + 300,
    nonce: options.nonce ?? 'nonce'.repeat(9).slice(0, 43),
    name: 'Verified Annotator',
    email: 'annotator@example.test',
    email_verified: true,
  }, { kid: keyId, alg: 'RS256', typ: 'JWT' }, privateKey)
  const configuration = new Configuration({
    issuer: issuerUrl,
    authorization_endpoint: `${issuerUrl}/authorize`,
    token_endpoint: `${issuerUrl}/token`,
    jwks_uri: `${issuerUrl}/jwks`,
  }, clientId, { client_secret: clientSecret }, ClientSecretBasic(clientSecret))
  const fetchMock: CustomFetch = async (url) => {
    if (url === `${issuerUrl}/token`) {
      return Response.json({ access_token: 'mock-access-token', token_type: 'Bearer', expires_in: 300, id_token: idToken })
    }
    if (url === `${issuerUrl}/jwks`) {
      return Response.json({ keys: [{ ...publicJwk, kid: keyId, alg: 'RS256', use: 'sig' }] })
    }
    throw new Error(`Unexpected OpenID Connect request: ${url}`)
  }
  configuration[customFetch] = fetchMock
  return createOpenIdProviderFromConfiguration(configuration, {
    issuerUrl,
    clientId,
    clientSecret,
    redirectUri,
  })
}

function signJwt(payload: Record<string, unknown>, header: Record<string, string>, privateKey: ReturnType<typeof generateKeyPairSync>['privateKey']) {
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url')
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const signingInput = `${encodedHeader}.${encodedPayload}`
  const signer = createSign('RSA-SHA256')
  signer.update(signingInput)
  signer.end()
  return `${signingInput}.${signer.sign(privateKey).toString('base64url')}`
}
