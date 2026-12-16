import { createAuthClient } from 'better-auth/client'
import {
  twoFactorClient,
  emailOTPClient,
  phoneNumberClient,
} from 'better-auth/client/plugins'

// Same-origin by default: the POS origin proxies /api/* to the backend
// (VITE_API_URL defaults to /api), so auth calls belong on this origin.
// An explicit VITE_BETTER_AUTH_URL still wins. (Unchanged from head —
// only the Phase 3 plugins are added; whether OTP/TOTP is offered is
// decided by GET /auth/login-methods, see login-methods.ts.)
const baseURL =
  import.meta.env.VITE_BETTER_AUTH_URL ||
  (typeof window !== 'undefined'
    ? window.location.origin
    : 'http://localhost:4000')

export const authClient = createAuthClient({
  baseURL,
  basePath: '/api/better-auth',
  plugins: [twoFactorClient(), emailOTPClient(), phoneNumberClient()],
})
