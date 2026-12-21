import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { AxiosError } from 'axios'
import {
  apiClient,
  buildSessionExpiredRedirect,
  shouldRedirectOnSessionExpiry,
  sessionRedirect,
} from './api-client'
import { useAuthStore } from '@/stores/auth-store'
import { authClient } from '@/lib/better-auth-client'

// Session recovery is Better Auth only: a 401 revalidates the BA session
// via getSession and replays once when a session exists. The real client
// would fire an unmocked get-session fetch in the test browser (hangs /
// proxy errors), stalling recovery past the test timeout — mock it:
// default = no BA session (definitively absent).
vi.mock('@/lib/better-auth-client', () => ({
  authClient: { getSession: vi.fn() },
}))

const getSessionMock = vi.mocked(authClient.getSession)

const BA_SESSION = {
  data: { session: { id: 'ba-session' }, user: { id: 'u1' } },
} as any

function unauthorized(config: any): never {
  throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, config, {
    status: 401,
    statusText: 'Unauthorized',
    data: { message: 'Authentication required' },
    headers: {},
    config,
  } as any)
}

/** Adapter that 401s the first attempt (config._retry unset) and replays ok. */
function retryAdapter(seen?: any[]) {
  return (async (config: any) => {
    seen?.push(config)
    if (config._retry) {
      return {
        data: { ok: true, url: config.url },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }
    return unauthorized(config)
  }) as any
}

describe('apiClient Better Auth session recovery', () => {
  beforeEach(() => {
    useAuthStore.getState().auth.reset()
    vi.restoreAllMocks()
    getSessionMock.mockReset().mockResolvedValue({ data: null } as any)
    apiClient.defaults.adapter = retryAdapter()
  })

  it('replays via a valid Better Auth session, sending no Authorization header', async () => {
    getSessionMock.mockResolvedValue(BA_SESSION)
    const seen: any[] = []
    apiClient.defaults.adapter = retryAdapter(seen)

    const res = await apiClient.get('/protected/ba')

    expect(res.data.ok).toBe(true)
    expect(getSessionMock).toHaveBeenCalledTimes(1)
    // Cookie auth only — neither attempt carries a Bearer header.
    expect(seen).toHaveLength(2)
    for (const config of seen) {
      expect(config.headers?.Authorization).toBeUndefined()
    }
  })

  it('revalidates the BA session fresh for each new 401', async () => {
    getSessionMock.mockResolvedValue(BA_SESSION)

    await apiClient.get('/a')
    await apiClient.get('/b')

    // Two DISTINCT 401s must trigger two separate get-session checks —
    // a settled recovery must never be reused for a later 401.
    expect(getSessionMock).toHaveBeenCalledTimes(2)
  })

  it('recovers after a hung get-session times out and the next backoff round succeeds', async () => {
    vi.useFakeTimers()
    try {
      // First get-session never settles (bounded wait → transient), the
      // retry after the 2s backoff finds the session (deploy window).
      getSessionMock
        .mockImplementationOnce(() => new Promise(() => {}) as any)
        .mockResolvedValue(BA_SESSION)

      const request = apiClient.get('/protected/hung-ba')
      // 4s get-session timeout + 2s backoff before round two.
      await vi.advanceTimersByTimeAsync(6001)

      const res = await request
      expect(res.data.ok).toBe(true)
      expect(getSessionMock).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('redirects immediately when the BA session is definitively absent', async () => {
    vi.useFakeTimers()
    try {
      // get-session resolves with no session: recovery must fail at once
      // — no session exists, so the 30s backoff only stranded users on
      // the login spinner. Backoff is for transient failures only.
      const assignSpy = vi
        .spyOn(sessionRedirect, 'assign')
        .mockImplementation(() => {})

      const request = apiClient.get('/protected/no-session')
      const assertion = expect(request).rejects.toBeTruthy()
      // No timer advance: definitive-absent must not wait out backoff.
      await vi.advanceTimersByTimeAsync(0)
      await assertion

      expect(getSessionMock).toHaveBeenCalledTimes(1)
      // Fresh visitor (never logged in): plain sign-in redirect, NO
      // expired banner — their session did not expire, it never existed.
      const url = assignSpy.mock.calls[0][0] as string
      expect(url).toMatch(/^\/admin\/sign-in\?redirect=/)
      expect(url).not.toContain('expired=1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('never triggers recovery for 401s on the login-methods endpoint itself', async () => {
    await expect(apiClient.get('/auth/login-methods')).rejects.toMatchObject({
      response: { status: 401 },
    })
    expect(getSessionMock).not.toHaveBeenCalled()
  })

  it('marks expired only when a session actually existed', () => {
    // Had a session that expired → banner.
    expect(buildSessionExpiredRedirect('/admin/op/orders?page=2', '', true)).toBe(
      '/admin/sign-in?redirect=%2Fop%2Forders%3Fpage%3D2&expired=1',
    )
    // Never logged in → return path kept, no expired banner.
    expect(buildSessionExpiredRedirect('/admin/op/orders?page=2', '', false)).toBe(
      '/admin/sign-in?redirect=%2Fop%2Forders%3Fpage%3D2',
    )
  })
})

describe('apiClient session expiry (G-21)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useAuthStore.getState().auth.reset()
    vi.restoreAllMocks()
    // Every get-session fails transiently (backend down) → the backoff
    // loop [0, 2, 4, 8, 16]s exhausts.
    getSessionMock.mockReset().mockRejectedValue(new Error('get-session unavailable'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('redirects only when a session was authenticated or the user is not on the sign-in page', () => {
    expect(shouldRedirectOnSessionExpiry(true, '/admin/op/orders')).toBe(true)
    expect(shouldRedirectOnSessionExpiry(false, '/admin/op/orders')).toBe(true)
    // No session + already on the sign-in page → a failed anonymous call, no bounce.
    expect(shouldRedirectOnSessionExpiry(false, '/admin/sign-in')).toBe(false)
  })

  it('logs out and redirects with expired=1 when recovery retries exhaust on a 401', async () => {
    // A real session existed and expired → the banner is correct here.
    useAuthStore.getState().auth.setSessionState('authenticated')
    const assignSpy = vi
      .spyOn(sessionRedirect, 'assign')
      .mockImplementation(() => {})
    apiClient.defaults.adapter = async (config) => unauthorized(config) as never
    const resetSpy = vi.spyOn(useAuthStore.getState().auth, 'reset')

    const request = apiClient.get('/hr/anything')
    // Attach the rejection handler BEFORE advancing timers: the request
    // rejects during the backoff advance, and a handler attached only
    // afterwards leaves an unhandled AxiosError (CI #946).
    const assertion = expect(request).rejects.toBeTruthy()
    await vi.advanceTimersByTimeAsync(31000)

    await assertion
    // One get-session per backoff round: [0, 2, 4, 8, 16]s.
    expect(getSessionMock).toHaveBeenCalledTimes(5)
    expect(resetSpy).toHaveBeenCalled()
    expect(assignSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^\/admin\/sign-in\?/),
    )
    expect(assignSpy).toHaveBeenCalledWith(expect.stringContaining('expired=1'))
  })
})
