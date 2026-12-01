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
})
