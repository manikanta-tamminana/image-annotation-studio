import {
  authorizationCodeGrant,
  buildAuthorizationUrl,
  calculatePKCECodeChallenge,
  ClientSecretBasic,
  discovery,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
} from 'openid-client'
import type { Configuration } from 'openid-client'
import type { VerifiedExternalIdentity } from './identityService.js'

export type OpenIdSettings = {
  issuerUrl: string
  clientId: string
  clientSecret: string
  redirectUri: string
}

export type OidcLoginTransaction = {
  state: string
  nonce: string
  codeVerifier: string
  createdAt: number
}

export type OidcProvider = {
  createAuthorizationUrl(transaction: OidcLoginTransaction): Promise<URL>
  verifyAuthorizationResponse(callbackUrl: URL, transaction: OidcLoginTransaction): Promise<VerifiedExternalIdentity>
}

export async function createOpenIdProvider(settings: OpenIdSettings): Promise<OidcProvider> {
  const configuration = await discovery(
    new URL(settings.issuerUrl),
    settings.clientId,
    { client_secret: settings.clientSecret },
    ClientSecretBasic(settings.clientSecret),
    { timeout: 5 },
  )
  return createOpenIdProviderFromConfiguration(configuration, settings)
}

/** Kept separate so protocol checks can be exercised against controlled test metadata. */
export function createOpenIdProviderFromConfiguration(
  configuration: Configuration,
  settings: OpenIdSettings,
): OidcProvider {
  return {
    async createAuthorizationUrl(transaction) {
      const codeChallenge = await calculatePKCECodeChallenge(transaction.codeVerifier)
      return buildAuthorizationUrl(configuration, {
        redirect_uri: settings.redirectUri,
        response_type: 'code',
        scope: 'openid profile email',
        state: transaction.state,
        nonce: transaction.nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      })
    },
    async verifyAuthorizationResponse(callbackUrl, transaction) {
      const tokens = await authorizationCodeGrant(configuration, callbackUrl, {
        expectedState: transaction.state,
        expectedNonce: transaction.nonce,
        pkceCodeVerifier: transaction.codeVerifier,
        idTokenExpected: true,
      })
      const claims = tokens.claims() as Record<string, unknown> | undefined
      if (!claims || claims.iss !== settings.issuerUrl || typeof claims.sub !== 'string' || !claims.sub) {
        throw new Error('OpenID Connect identity claims are incomplete.')
      }
      const email = typeof claims.email === 'string' ? claims.email : null
      const displayName = typeof claims.name === 'string'
        ? claims.name
        : email ?? claims.sub
      return {
        issuer: settings.issuerUrl,
        subject: claims.sub,
        displayName,
        email,
        emailVerified: claims.email_verified === true,
      }
    },
  }
}

export function createOidcLoginTransaction(now = Date.now()): OidcLoginTransaction {
  return {
    state: randomState(),
    nonce: randomNonce(),
    codeVerifier: randomPKCECodeVerifier(),
    createdAt: now,
  }
}
