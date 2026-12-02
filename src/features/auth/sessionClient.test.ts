import { afterEach, describe, expect, it, vi } from 'vitest'
import { logoutSession, readSessionStatus } from './sessionClient'

describe('session client', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.cookie = 'ias_csrf=; Max-Age=0; Path=/'
    document.cookie = '__Host-ias_csrf=; Max-Age=0; Path=/'
  })

  it('treats an unconfigured API as a local-only workspace', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })))
    await expect(readSessionStatus()).resolves.toEqual({ kind: 'local' })
  })

  it('surfaces an enabled but signed-out session endpoint', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 401 })))
    await expect(readSessionStatus()).resolves.toEqual({ kind: 'signed-out' })
  })

  it('validates and returns the authenticated profile contract', async () => {
    const profile = {
      userId: 'user-1', displayName: 'Annotator', expiresAt: null,
      memberships: [{ workspaceId: 'workspace-1', workspaceName: 'Materials', role: 'annotator' }],
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(profile)))
    await expect(readSessionStatus()).resolves.toEqual({ kind: 'signed-in', profile })
  })

  it('does not trust a malformed profile response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ userId: 'user-1', memberships: [{ role: 'superuser' }] })))
    await expect(readSessionStatus()).resolves.toEqual({ kind: 'local' })
  })

  it('sends the readable CSRF cookie as the logout header', async () => {
    document.cookie = 'ias_csrf=test-token; Path=/'
    const request = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', request)
    await logoutSession()
    expect(request).toHaveBeenCalledWith('/api/v1/session/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'x-csrf-token': 'test-token' },
    })
  })

  it('surfaces logout CSRF failures instead of pretending the session ended', async () => {
    document.cookie = 'ias_csrf=test-token; Path=/'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 403 })))
    await expect(logoutSession()).rejects.toThrow(/protection check failed/i)
  })
})
