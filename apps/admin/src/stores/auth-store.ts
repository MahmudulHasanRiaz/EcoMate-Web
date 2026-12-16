import { create } from 'zustand'
import { getCookie, setCookie, removeCookie } from '@/lib/cookies'

const ACCESS_TOKEN_KEY = 'eco_mate_access_token'
const USER_KEY = 'eco_mate_user'

function loadCachedUser(): AuthUser | null {
  // Prefetched /auth/me result (inline script fires it during bundle download)
  try {
    const raw = sessionStorage.getItem('admin_prefetch')
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed.authMe) {
        const u = parsed.authMe.user || parsed.authMe
        if (u && u.id) {
          return {
            id: u.id,
            email: u.email,
            role: u.role,
            permissions: u.permissions || [],
            firstName: u.firstName,
            lastName: u.lastName,
            username: u.username,
          }
        }
      }
    }
  } catch { /* fall through */ }
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? (JSON.parse(raw) as AuthUser) : null
  } catch {
    return null
  }
}

function saveCachedUser(user: AuthUser | null) {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user))
    else localStorage.removeItem(USER_KEY)
  } catch { /* ignore */ }
}

interface AuthUser {
  id: string
  email: string
  role: string
  permissions: string[]
  /** From /auth/me — the account holder's own profile name. */
  firstName?: string
  lastName?: string
  username?: string
  /** TOTP enrolment state from /auth/me (Phase 3); absent on old backends. */
  twoFactorEnabled?: boolean
}

/**
 * Session state is derived from the Better Auth session cookie (Phase 3),
 * not from a stored token:
 *  - 'unknown'       — session check has not finished; render the loader,
 *                      never bounce to sign-in yet (dual-acceptance: a
 *                      legacy-token user and a BA-cookie user both pass).
 *  - 'authenticated' — BA session and/or legacy token accepted by /auth/me.
 *  - 'anonymous'     — definitively signed out.
 *
 * `accessToken` is kept ONLY for the dual-acceptance window: a legacy JWT
 * minted before the cutover is still sent as a Bearer header until it
 * expires or a BA session replaces it. New sign-ins never set it.
 */
export type SessionState = 'unknown' | 'authenticated' | 'anonymous'

interface AuthState {
  auth: {
    user: AuthUser | null
    setUser: (user: AuthUser | null) => void
    sessionState: SessionState
    setSessionState: (state: SessionState) => void
    /** @deprecated dual-acceptance only — see SessionState note above. */
    accessToken: string
    setAccessToken: (accessToken: string) => void
    resetAccessToken: () => void
    reset: () => void
  }
}

export const useAuthStore = create<AuthState>()((set) => {
  const initToken = getCookie(ACCESS_TOKEN_KEY) || ''
  return {
    auth: {
      // Cached user renders instantly on reload; /auth/me refreshes it.
      user: loadCachedUser(),
      setUser: (user) => {
        // Normalise so every consumer reads a permissions array, never
        // `undefined` (sign-in responses carry no permissions key).
        const next = user ? { ...user, permissions: user.permissions || [] } : user
        saveCachedUser(next)
        set((state) => ({
          ...state,
          auth: {
            ...state.auth,
            user: next,
            sessionState: next ? 'authenticated' : state.auth.sessionState,
          },
        }))
      },
      // A legacy token or a cached user means "probably signed in" — stay
      // in 'unknown' (loader) until /auth/me or the BA session check
      // confirms, instead of bouncing a valid session to sign-in.
      sessionState: 'unknown',
      setSessionState: (sessionState) =>
        set((state) => ({ ...state, auth: { ...state.auth, sessionState } })),
      accessToken: initToken,
      setAccessToken: (accessToken) =>
        set((state) => {
          setCookie(ACCESS_TOKEN_KEY, accessToken)
          return { ...state, auth: { ...state.auth, accessToken } }
        }),
      resetAccessToken: () =>
        set((state) => {
          removeCookie(ACCESS_TOKEN_KEY)
          return { ...state, auth: { ...state.auth, accessToken: '' } }
        }),
      reset: () =>
        set((state) => {
          removeCookie(ACCESS_TOKEN_KEY)
          saveCachedUser(null)
          return {
            ...state,
            auth: {
              ...state.auth,
              user: null,
              accessToken: '',
              sessionState: 'anonymous' as SessionState,
            },
          }
        }),
    },
  }
})
