import axios from 'axios'
import { useAuthStore } from '@/stores/auth-store'
import { getCookie } from '@/lib/cookies'
import { authClient } from '@/lib/better-auth-client'

const ACCESS_TOKEN_KEY = 'eco_mate_access_token'

function resolveApiUrl(): string {
  if (import.meta.env.VITE_API_URL) return import.meta.env.VITE_API_URL
  return '/api'
}

const API_BASE_URL = resolveApiUrl()

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
})

/**
 * Sign-in redirect used when a session can no longer be recovered.
 * `expired=1` lets the sign-in page surface a friendly "session expired"
 * banner instead of a silent bounce. The current admin route is preserved
 * (stripped of the /admin base) so the user can return after logging in.
 */
export function buildSessionExpiredRedirect(pathname: string, search: string): string {
  let returnPath = pathname + search
  if (returnPath.startsWith('/admin/')) {
    returnPath = '/' + returnPath.slice(7)
  }
  const returnUrl = encodeURIComponent(returnPath)
  return `/admin/sign-in?redirect=${returnUrl}&expired=1`
}

/**
 * Only redirect on an expired session when there WAS an authenticated
 * session. A bare 401 with no session while already on the sign-in page
 * is just a failed anonymous call — bouncing there again would loop.
 */
export function shouldRedirectOnSessionExpiry(hadSession: boolean, pathname: string): boolean {
  return hadSession || pathname !== '/admin/sign-in'
}

/**
 * Injectable navigation seam. Tests replace `assign` so the exhausted-
 * recovery path can be asserted without navigating the test browser away.
 */
export const sessionRedirect = {
  assign: (url: string) => window.location.assign(url),
}

/**
 * Phase 3 session recovery (replaces the legacy 401 → /auth/refresh loop
 * as the primary path):
 *
 *  1. Better Auth session: the BA cookie is sliding (1-day refresh), so a
 *     401 usually means the cookie cache lapsed or the backend restarted.
 *     `authClient.getSession()` revalidates against the server; if a
 *     session exists the original request is replayed once (cookie auth).
 *  2. Dual-acceptance fallback: a pre-cutover legacy refresh cookie may
 *     still mint a legacy access token during the window. Only attempted
 *     when a legacy token was present, so BA-only users never hit it.
 *  3. Both fail → clear auth and redirect to sign-in with `expired=1`
 *     (unchanged UX).
 *
 * Recovery is deduped across concurrent 401s and retried with backoff so
 * a backend restart/deploy window (5–30s) does not log the user out.
 */
let recoveryPromise: Promise<boolean> | null = null

const RECOVERY_RETRY_DELAYS = [0, 2000, 4000, 8000, 16000]

// A hung get-session (proxy/iframe stall, backend restart) must never
// stall recovery: without a bound it blocks the legacy-refresh fallback
// for the whole backoff window and the original request never settles.
const BA_SESSION_TIMEOUT_MS = 4000

async function tryBetterAuthSession(): Promise<boolean> {
  try {
    const { data } = await Promise.race([
      authClient.getSession(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('get-session timeout')), BA_SESSION_TIMEOUT_MS),
      ),
    ])
    return !!data?.session
  } catch {
    return false
  }
}

async function tryLegacyRefresh(): Promise<boolean> {
  // Only legacy-token holders can have a legacy refresh cookie.
  if (!getCookie(ACCESS_TOKEN_KEY) && !useAuthStore.getState().auth.accessToken) {
    return false
  }
  try {
    const res = await axios.post<{ accessToken: string }>(
      `${API_BASE_URL}/auth/refresh`,
      {},
      { withCredentials: true },
    )
    if (res.data?.accessToken) {
      useAuthStore.getState().auth.setAccessToken(res.data.accessToken)
      return true
    }
    return false
  } catch {
    return false
  }
}

export function recoverSession(): Promise<boolean> {
  if (!recoveryPromise) {
    recoveryPromise = (async () => {
      for (const delay of RECOVERY_RETRY_DELAYS) {
        if (delay > 0) await new Promise((r) => setTimeout(r, delay))
        if (await tryBetterAuthSession()) return true
        if (await tryLegacyRefresh()) return true
      }
      return false
    })().finally(() => {
      recoveryPromise = null
    })
  }
  return recoveryPromise
}

apiClient.interceptors.request.use((config) => {
  const store = useAuthStore.getState().auth

  // Dual-acceptance only: send a pre-cutover legacy JWT while one exists.
  // BA sessions authenticate via the httpOnly cookie (withCredentials).
  const cookieToken = getCookie(ACCESS_TOKEN_KEY) || ''
  let token = store.accessToken
  if (cookieToken && cookieToken !== token) {
    store.setAccessToken(cookieToken)
    token = cookieToken
  }
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  if (config.data instanceof FormData) {
    if (config.headers) {
      delete config.headers['Content-Type']
      delete config.headers['content-type']
    }
  }
  return config
})

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config

    // Never recover on auth endpoints themselves.
    const url: string = originalRequest?.url ?? ''
    const isAuthPath =
      url.includes('/auth/login') ||
      url.includes('/auth/admin-login') ||
      url.includes('/auth/refresh') ||
      url.includes('/auth/login-methods')
    if (isAuthPath) {
      return Promise.reject(error)
    }

    if (error.response?.status !== 401) {
      return Promise.reject(error)
    }

    if (originalRequest._retry) {
      return Promise.reject(error)
    }
    originalRequest._retry = true

    const recovered = await recoverSession()
    if (recovered) {
      // Replay once. Refresh the Bearer header in case the legacy
      // fallback rotated the token; BA cookie rides along automatically.
      const token = useAuthStore.getState().auth.accessToken
      if (token) originalRequest.headers.Authorization = `Bearer ${token}`
      return apiClient(originalRequest)
    }

    // Session is definitively gone. Clear auth so protected UI sees a
    // logged-out state immediately, then keep the expired=1 UX.
    const hadSession =
      !!originalRequest.headers?.Authorization ||
      useAuthStore.getState().auth.sessionState === 'authenticated' ||
      !!useAuthStore.getState().auth.user
    useAuthStore.getState().auth.reset()
    if (shouldRedirectOnSessionExpiry(hadSession, window.location.pathname)) {
      sessionRedirect.assign(
        buildSessionExpiredRedirect(window.location.pathname, window.location.search),
      )
    }
    return Promise.reject(error)
  },
)
