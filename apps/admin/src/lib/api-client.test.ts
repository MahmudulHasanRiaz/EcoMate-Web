import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import axios, { AxiosError } from 'axios'
import {
  apiClient,
  buildSessionExpiredRedirect,
  shouldRedirectOnSessionExpiry,
  sessionRedirect,
} from './api-client'
import { useAuthStore } from '@/stores/auth-store'
import { authClient } from '@/lib/better-auth-client'

// Phase 3 recovery checks the Better Auth session BEFORE the legacy
// refresh. The real client would fire an unmocked get-session fetch in
// jsdom (hangs / proxy errors), stalling recovery past the test timeout
// — mock it: default = no BA session, so legacy refresh is exercised.
vi.mock('@/lib/better-auth-client', () => ({
  authClient: { getSession: vi.fn() },
}))

const getSessionMock = vi.mocked(authClient.getSession)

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
function retryAdapter() {
  return (async (config: any) => {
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

describe('apiClient refresh interceptor', () => {
  beforeEach(() => {
    useAuthStore.getState().auth.reset()
    document.cookie =
      'eco_mate_access_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/'
    vi.restoreAllMocks()
    getSessionMock.mockReset().mockResolvedValue({ data: null } as any)
    apiClient.defaults.adapter = retryAdapter()
  })

  it('refreshes on a 401 and replays the original request with the rotated token', async () => {
    const refreshSpy = vi.spyOn(axios, 'post').mockImplementation(async (url) => {
      expect(String(url)).toContain('/auth/refresh')
      return { data: { accessToken: 'fresh-access-token' } } as any
    })

    const res = await apiClient.get('/protected/resource')

    expect(res.data.ok).toBe(true)
    expect(refreshSpy).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().auth.accessToken).toBe('fresh-access-token')
  })

  it('issues a FRESH refresh for each new 401 instead of reusing a stale token', async () => {
    let refreshCount = 0
    vi.spyOn(axios, 'post').mockImplementation(async () => {
      refreshCount += 1
      return { data: { accessToken: `refreshed-${refreshCount}` } } as any
    })

    await apiClient.get('/a')
    await apiClient.get('/b')

    // Two DISTINCT 401s must trigger two separate /auth/refresh calls — before
    // the fix the second one reused the first (now-expired) token and failed.
    expect(refreshCount).toBe(2)
  })

  it('replays via a valid Better Auth session without legacy refresh', async () => {
    getSessionMock.mockResolvedValue({
      data: { session: { id: 'ba-session' }, user: { id: 'u1' } },
    } as any)
    const postSpy = vi.spyOn(axios, 'post')

    const res = await apiClient.get('/protected/ba')

    expect(res.data.ok).toBe(true)
    expect(getSessionMock).toHaveBeenCalled()
    expect(postSpy).not.toHaveBeenCalled()
  })

  it('legacy refresh still recovers when get-session hangs (bounded wait)', async () => {
    vi.useFakeTimers()
    try {
      // Never settles — recovery must time it out, not stall forever.
      getSessionMock.mockImplementation(() => new Promise(() => {}) as any)
      vi.spyOn(axios, 'post').mockResolvedValue({
        data: { accessToken: 'legacy-fresh' },
      } as any)

      const request = apiClient.get('/protected/hung-ba')
      await vi.advanceTimersByTimeAsync(4001)

      const res = await request
      expect(res.data.ok).toBe(true)
      expect(useAuthStore.getState().auth.accessToken).toBe('legacy-fresh')
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops legacy refresh after a definitive 401 instead of retrying every backoff round', async () => {
    vi.useFakeTimers()
    try {
      // No BA session, no refresh cookie: /auth/refresh itself 401s.
      // Recovery must spend ONE legacy POST, then only re-check BA
      // across the backoff window before redirecting (CI #944: gating
      // legacy refresh on a visible access token meant it never ran
      // at all when the access cookie was gone but the httpOnly
      // refresh cookie was still valid — recovery burned the full
      // 30s backoff and bounced to sign-in).
      const assignSpy = vi
        .spyOn(sessionRedirect, 'assign')
        .mockImplementation(() => {})
      const refreshSpy = vi.spyOn(axios, 'post').mockRejectedValue(
        new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', undefined, undefined, {
          status: 401,
          statusText: 'Unauthorized',
          data: {},
          headers: {},
          config: {} as any,
        } as any),
      )

      const request = apiClient.get('/protected/no-refresh-cookie')
      const assertion = expect(request).rejects.toBeTruthy()
      await vi.advanceTimersByTimeAsync(31000)
      await assertion

      expect(refreshSpy).toHaveBeenCalledTimes(1)
      expect(assignSpy).toHaveBeenCalledWith(
        expect.stringContaining('expired=1'),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('never triggers a refresh for 401s on the auth/login endpoint itself', async () => {
    const postSpy = vi.spyOn(axios, 'post').mockResolvedValue({
      data: { accessToken: 'x' },
    } as any)
    await expect(apiClient.post('/auth/login')).rejects.toMatchObject({
      response: { status: 401 },
    })
    // No refresh is attempted when the failing request is on an auth path.
    expect(postSpy).not.toHaveBeenCalled()
  })

  it('builds a sign-in redirect URL that preserves the request path and marks expired', () => {
    expect(buildSessionExpiredRedirect('/admin/op/orders?page=2', '')).toBe(
      '/admin/sign-in?redirect=%2Fop%2Forders%3Fpage%3D2&expired=1',
    )
    expect(buildSessionExpiredRedirect('/admin/sign-in', '?expired=1')).toContain('expired=1')
  })
})

describe('apiClient session expiry (G-21)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useAuthStore.getState().auth.reset()
    document.cookie =
      'eco_mate_access_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/'
    vi.restoreAllMocks()
    getSessionMock.mockReset().mockResolvedValue({ data: null } as any)
    // Every refresh attempt fails → the backoff loop exhausts.
    vi.spyOn(axios, 'post').mockRejectedValue(new Error('refresh unavailable'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('redirects only when a session was authenticated or the user is not on the sign-in page', () => {
    expect(shouldRedirectOnSessionExpiry(true, '/admin/op/orders')).toBe(true)
    expect(shouldRedirectOnSessionExpiry(false, '/admin/op/orders')).toBe(true)
    // No token + already on the sign-in page → a failed anonymous call, no bounce.
    expect(shouldRedirectOnSessionExpiry(false, '/admin/sign-in')).toBe(false)
  })

  it('logs out and redirects with expired=1 when refresh retries exhaust on a 401', async () => {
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
    expect(resetSpy).toHaveBeenCalled()
    expect(assignSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^\/admin\/sign-in\?/),
    )
    expect(assignSpy).toHaveBeenCalledWith(expect.stringContaining('expired=1'))
  })
})