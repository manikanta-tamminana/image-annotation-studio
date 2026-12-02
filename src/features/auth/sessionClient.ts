export type WorkspaceMembership = {
  workspaceId: string
  workspaceName: string
  role: 'owner' | 'admin' | 'annotator' | 'reviewer'
}

export type SessionProfile = {
  userId: string
  displayName: string
  memberships: WorkspaceMembership[]
  expiresAt: string | null
}

export type SessionStatus =
  | { kind: 'checking' }
  | { kind: 'local' }
  | { kind: 'signed-out' }
  | { kind: 'signed-in'; profile: SessionProfile }

/** A missing/unreachable API keeps the browser-local workspace fully usable. */
export async function readSessionStatus(): Promise<SessionStatus> {
  try {
    const response = await fetch('/api/v1/session', { credentials: 'same-origin' })
    if (response.status === 401) return { kind: 'signed-out' }
    if (!response.ok) return { kind: 'local' }

    const profile = parseSessionProfile(await response.json())
    return profile ? { kind: 'signed-in', profile } : { kind: 'local' }
  } catch {
    return { kind: 'local' }
  }
}

/** Revoke the server session with its browser-readable, session-bound CSRF token. */
export async function logoutSession(): Promise<void> {
  const csrfToken = readCsrfToken()
  if (!csrfToken) throw new Error('The session protection token is missing. Reload the page and try again.')

  const response = await fetch('/api/v1/session/logout', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'x-csrf-token': csrfToken },
  })
  if (response.status === 204 || response.status === 401) return
  throw new Error(response.status === 403
    ? 'The session protection check failed. Reload the page and try again.'
    : 'Could not sign out. Try again.')
}

export function readCsrfToken(): string | null {
  const names = new Set(['ias_csrf', '__Host-ias_csrf'])
  const matches = document.cookie.split(';').map((part) => part.trim()).filter((part) => {
    const separator = part.indexOf('=')
    return separator >= 0 && names.has(part.slice(0, separator))
  })
  if (matches.length !== 1) return null
  const value = matches[0]?.slice(matches[0].indexOf('=') + 1)
  if (!value) return null
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

function parseSessionProfile(value: unknown): SessionProfile | null {
  if (!isRecord(value) || typeof value.userId !== 'string' || typeof value.displayName !== 'string' || !Array.isArray(value.memberships)) return null
  if (value.expiresAt !== null && typeof value.expiresAt !== 'string') return null

  const memberships = value.memberships.filter(isRecord).map((membership) => {
    if (
      typeof membership.workspaceId !== 'string'
      || typeof membership.workspaceName !== 'string'
      || !isWorkspaceRole(membership.role)
    ) return null
    return {
      workspaceId: membership.workspaceId,
      workspaceName: membership.workspaceName,
      role: membership.role,
    }
  })
  if (memberships.some((membership) => membership === null)) return null

  return {
    userId: value.userId,
    displayName: value.displayName,
    memberships: memberships as WorkspaceMembership[],
    expiresAt: value.expiresAt,
  }
}

function isWorkspaceRole(value: unknown): value is WorkspaceMembership['role'] {
  return value === 'owner' || value === 'admin' || value === 'annotator' || value === 'reviewer'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
