import { create } from 'zustand'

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
            avatar: u.avatar ?? null,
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
  /** Manual avatar from /auth/me (BA image / employee photo); null = Gravatar/initials. */
  avatar?: string | null
}

/**
 * Session state is derived from the Better Auth session cookie only
 * (legacy auth removed — no stored token anywhere):
 *  - 'unknown'       — session check has not finished; render the loader,
 *                      never bounce to sign-in yet.
 *  - 'authenticated' — BA session accepted by /auth/me.
 *  - 'anonymous'     — definitively signed out.
 */
export type SessionState = 'unknown' | 'authenticated' | 'anonymous'

interface AuthState {
  auth: {
    user: AuthUser | null
    setUser: (user: AuthUser | null) => void
    sessionState: SessionState
    setSessionState: (state: SessionState) => void
    reset: () => void
  }
}

export const useAuthStore = create<AuthState>()((set) => {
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
      // Stay in 'unknown' (loader) until /auth/me or the BA session check
      // confirms, instead of bouncing a valid session to sign-in.
      sessionState: 'unknown',
      setSessionState: (sessionState) =>
        set((state) => ({ ...state, auth: { ...state.auth, sessionState } })),
      reset: () =>
        set((state) => {
          saveCachedUser(null)
          return {
            ...state,
            auth: {
              ...state.auth,
              user: null,
              sessionState: 'anonymous' as SessionState,
            },
          }
        }),
    },
  }
})
