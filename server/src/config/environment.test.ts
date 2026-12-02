import { describe, expect, it } from 'vitest'
import { parseEnvironment } from './environment.js'

describe('parseEnvironment', () => {
  it('uses safe local defaults without requiring a database', () => {
    expect(parseEnvironment({})).toMatchObject({
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: 4000,
      DATABASE_POOL_MAX: 10,
    })
  })

  it('requires a PostgreSQL URL in production', () => {
    expect(() => parseEnvironment({ NODE_ENV: 'production' })).toThrow('DATABASE_URL is required in production')
  })

  it('rejects non-PostgreSQL URLs without including their value in the error', () => {
    expect(() => parseEnvironment({ DATABASE_URL: 'https://example.invalid/secret' }))
      .toThrow('DATABASE_URL must use a PostgreSQL URL')
  })

  it('rejects unsafe port and pool-size values', () => {
    expect(() => parseEnvironment({ PORT: '70000' })).toThrow('PORT')
    expect(() => parseEnvironment({ DATABASE_POOL_MAX: '0' })).toThrow('DATABASE_POOL_MAX')
  })

  it('requires the complete OIDC set if any OIDC setting is supplied', () => {
    expect(() => parseEnvironment({ OIDC_CLIENT_ID: 'client' })).toThrow('PUBLIC_ORIGIN is required with OIDC configuration')
  })

  it('validates same-origin callback settings and a 256-bit state encryption key', () => {
    const oidc = {
      DATABASE_URL: 'postgresql://localhost/image_annotation',
      PUBLIC_ORIGIN: 'http://localhost:4000',
      OIDC_ISSUER_URL: 'https://issuer.example.test',
      OIDC_CLIENT_ID: 'studio-client',
      OIDC_CLIENT_SECRET: 'secret-value',
      OIDC_REDIRECT_URI: 'http://localhost:4000/api/v1/auth/callback',
      OIDC_STATE_ENCRYPTION_KEY: 'a'.repeat(64),
      OBJECT_STORAGE_BUCKET: 'studio-images',
      OBJECT_STORAGE_REGION: 'us-east-1',
    }
    expect(parseEnvironment(oidc)).toMatchObject(oidc)
    expect(() => parseEnvironment({ ...oidc, OIDC_REDIRECT_URI: 'http://attacker.example.test/callback' }))
      .toThrow('OIDC_REDIRECT_URI must be a path on PUBLIC_ORIGIN')
    expect(() => parseEnvironment({ ...oidc, OIDC_REDIRECT_URI: 'http://localhost:4000/other/callback' }))
      .toThrow('OIDC_REDIRECT_URI must use the implemented /api/v1/auth/callback path')
    expect(() => parseEnvironment({ ...oidc, OIDC_STATE_ENCRYPTION_KEY: 'weak-secret' }))
      .toThrow('OIDC_STATE_ENCRYPTION_KEY')
  })

  it('requires secure OIDC configuration in production', () => {
    expect(() => parseEnvironment({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://localhost/db' }))
      .toThrow('PUBLIC_ORIGIN is required with OIDC configuration')
    expect(() => parseEnvironment({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://localhost/db',
      PUBLIC_ORIGIN: 'http://localhost:4000',
      OIDC_ISSUER_URL: 'https://issuer.example.test',
      OIDC_CLIENT_ID: 'studio-client',
      OIDC_CLIENT_SECRET: 'secret-value',
      OIDC_REDIRECT_URI: 'http://localhost:4000/api/v1/auth/callback',
      OIDC_STATE_ENCRYPTION_KEY: 'a'.repeat(64),
      OBJECT_STORAGE_BUCKET: 'studio-images',
      OBJECT_STORAGE_REGION: 'us-east-1',
    })).toThrow('PUBLIC_ORIGIN must use HTTPS in production')
  })

  it('requires either S3-compatible storage or an absolute private directory for authenticated image routes', () => {
    const oidc = {
      DATABASE_URL: 'postgresql://localhost/image_annotation',
      PUBLIC_ORIGIN: 'http://localhost:5173',
      OIDC_ISSUER_URL: 'https://issuer.example.test',
      OIDC_CLIENT_ID: 'studio-client',
      OIDC_CLIENT_SECRET: 'secret-value',
      OIDC_REDIRECT_URI: 'http://localhost:5173/api/v1/auth/callback',
      OIDC_STATE_ENCRYPTION_KEY: 'a'.repeat(64),
    }
    expect(() => parseEnvironment(oidc)).toThrow('OBJECT_STORAGE_BUCKET')
    expect(() => parseEnvironment({ ...oidc, IMAGE_STORAGE_DIR: 'relative/images' })).toThrow('IMAGE_STORAGE_DIR must be an absolute private storage path')
    expect(parseEnvironment({ ...oidc, IMAGE_STORAGE_DIR: '/private/tmp/studio-images' }).IMAGE_STORAGE_DIR)
      .toBe('/private/tmp/studio-images')
    expect(parseEnvironment({ ...oidc, OBJECT_STORAGE_BUCKET: 'studio-images', OBJECT_STORAGE_REGION: 'us-east-1' }))
      .toMatchObject({ OBJECT_STORAGE_BUCKET: 'studio-images', OBJECT_STORAGE_REGION: 'us-east-1' })
  })

  it('requires private object storage in production and validates endpoint transport', () => {
    expect(() => parseEnvironment({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://localhost/db' }))
      .toThrow('OBJECT_STORAGE_BUCKET')
    expect(() => parseEnvironment({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://localhost/db',
      OBJECT_STORAGE_BUCKET: 'studio-images', OBJECT_STORAGE_REGION: 'us-east-1',
      OBJECT_STORAGE_ENDPOINT: 'http://storage.example.test' }))
      .toThrow('OBJECT_STORAGE_ENDPOINT must use HTTPS in production')
  })
})
