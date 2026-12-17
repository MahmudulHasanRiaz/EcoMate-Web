import { beforeEach, describe, expect, it, vi } from 'vitest'

const getMock = vi.fn()
vi.mock('@/lib/api-client', () => ({
  apiClient: { get: (...args: unknown[]) => getMock(...args), post: vi.fn() },
}))

const authState: Record<string, unknown> = {}
vi.mock('@/stores/auth-store', () => ({
  useAuthStore: Object.assign(
    (selector: (s: unknown) => unknown) => selector({ auth: authState }),
    { getState: () => ({ auth: authState }) },
  ),
}))

import { hasActivationSession } from './activate'

const superAdmin = {
  id: 'u1',
  email: 'admin@example.com',
  role: 'superadmin',
  permissions: [],
}

beforeEach(() => {
  getMock.mockReset()
  Object.assign(authState, {
    accessToken: '',
    sessionState: 'unknown',
    user: null,
    setUser: vi.fn((u: unknown) => {
      authState.user = u
    }),
    setSessionState: vi.fn((s: string) => {
      authState.sessionState = s
    }),
  })
})

describe('hasActivationSession', () => {
  it('allows a Better Auth cookie session with no legacy access token', async () => {
    // Regression: Change License Key bounced an authenticated Super Admin
    // to sign-in (and back) because only accessToken was checked.
    getMock.mockResolvedValue({ data: { user: superAdmin } })
    await expect(hasActivationSession()).resolves.toBe(true)
    expect(getMock).toHaveBeenCalledWith('/auth/me')
    expect(authState.user).toMatchObject({ role: 'superadmin' })
    expect(authState.sessionState).toBe('authenticated')
  })

  it('rejects a definitively anonymous visitor (401)', async () => {
    getMock.mockRejectedValue({ response: { status: 401 } })
    await expect(hasActivationSession()).resolves.toBe(false)
  })

  it('rejects on 403', async () => {
    getMock.mockRejectedValue({ response: { status: 403 } })
    await expect(hasActivationSession()).resolves.toBe(false)
  })

  it('does not bounce on a transient failure (no redirect loop)', async () => {
    authState.user = superAdmin
    authState.sessionState = 'authenticated'
    getMock.mockRejectedValue(new Error('Network Error'))
    await expect(hasActivationSession()).resolves.toBe(true)
  })

  it('short-circuits a known-anonymous state without an API call', async () => {
    authState.sessionState = 'anonymous'
    await expect(hasActivationSession()).resolves.toBe(false)
    expect(getMock).not.toHaveBeenCalled()
  })
})
