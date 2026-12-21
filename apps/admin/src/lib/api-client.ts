import axios from 'axios'
import { useAuthStore } from '@/stores/auth-store'
import { authClient } from '@/lib/better-auth-client'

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
 * banner — ONLY when there WAS an authenticated session that expired.
 * A visitor who was never logged in gets the plain sign-in page (no
 * banner claiming their session expired). The current admin route is
 * preserved (stripped of the /admin base) so the user can return after
 * logging in.
 */
export function buildSessionExpiredRedirect(
  pathname: string,
  search: string,
  hadSession: boolean,
): string {
  let returnPath = pathname + search
  if (returnPath.startsWith('/admin/')) {
    returnPath = '/' + returnPath.slice(7)
  }
  const returnUrl = encodeURIComponent(returnPath)
  return hadSession
    ? `/admin/sign-in?redirect=${returnUrl}&expired=1`
    : `/admin/sign-in?redirect=${returnUrl}`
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
 * Session recovery — Better Auth only (legacy auth removed):
 *
 *  1. Better Auth session: the BA cookie is sliding (1-day refresh), so a
 *     401 usually means the cookie cache lapsed or the backend restarted.
 *     `authClient.getSession()` revalidates against the server; if a
 *     session exists the original request is replayed once (cookie auth).
 *  2. A resolved get-session with no session is definitive: no session
 *     exists to recover, so fail immediately instead of burning the
 *     backoff on a spinner before the sign-in page.
 *  3. Transient failures only (errors/timeouts — backend restart/deploy
 *     window) retry with backoff [0, 2, 4, 8, 16]s, deduped across
 *     concurrent 401s, so a deploy does not log the user out.
 *  4. Recovery exhausted/absent → clear auth and redirect to sign-in;
 *     `expired=1` (banner) only if a session actually existed.
 */
let recoveryPromise: Promise<boolean> | null = null

const RECOVERY_RETRY_DELAYS = [0, 2000, 4000, 8000, 16000]

// A hung get-session (proxy/iframe stall, backend restart) must never
// stall recovery: without a bound it blocks the whole backoff window
// and the original request never settles.
const BA_SESSION_TIMEOUT_MS = 4000

type BetterAuthSessionResult = 'ok' | 'definitive' | 'transient'

async function tryBetterAuthSession(): Promise<BetterAuthSessionResult> {
  try {
    const { data } = await Promise.race([
      authClient.getSession(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('get-session timeout')), BA_SESSION_TIMEOUT_MS),
      ),
    ])
    // A resolved response with no session is definitive: the server
    // answered and there is no BA session to recover. Only errors /
    // timeouts (backend restart, network) are transient.
    return data?.session ? 'ok' : 'definitive'
  } catch {
    return 'transient'
  }
}

export function recoverSession(): Promise<boolean> {
  if (!recoveryPromise) {
    recoveryPromise = (async () => {
      for (const delay of RECOVERY_RETRY_DELAYS) {
        if (delay > 0) await new Promise((r) => setTimeout(r, delay))
        const ba = await tryBetterAuthSession()
        if (ba === 'ok') return true
        // Session definitively absent: no session exists to recover, so
        // burning the 30s backoff only leaves the user on a spinner
        // before the sign-in page (login-page loader bug). Backoff
        // exists for transient failures (deploy window) only.
        if (ba === 'definitive') return false
      }
      return false
    })().finally(() => {
      recoveryPromise = null
    })
  }
  return recoveryPromise
}

apiClient.interceptors.request.use((config) => {
  // Better Auth only: the httpOnly session cookie (withCredentials)
  // authenticates every request — no Authorization header is sent.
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
    const isAuthPath = url.includes('/auth/login-methods')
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
      // Replay once; the BA session cookie rides along automatically.
      return apiClient(originalRequest)
    }

    // Session is definitively gone. Clear auth so protected UI sees a
    // logged-out state immediately. The expired banner shows only when
    // a session actually existed — never to a never-logged-in visitor.
    const hadSession =
      useAuthStore.getState().auth.sessionState === 'authenticated' ||
      !!useAuthStore.getState().auth.user
    useAuthStore.getState().auth.reset()
    if (shouldRedirectOnSessionExpiry(hadSession, window.location.pathname)) {
      sessionRedirect.assign(
        buildSessionExpiredRedirect(window.location.pathname, window.location.search, hadSession),
      )
    }
    return Promise.reject(error)
  },
)
