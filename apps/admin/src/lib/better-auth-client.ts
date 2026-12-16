import { createAuthClient } from 'better-auth/client'
import {
  twoFactorClient,
  emailOTPClient,
  phoneNumberClient,
} from 'better-auth/client/plugins'

const origin =
  typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'

/**
 * Better Auth client — the issuing side of admin sign-in from Phase 3.
 * Plugins are registered unconditionally on the client; whether a method
 * is *offered* is decided by GET /auth/login-methods (see login-methods.ts),
 * so a deployment without OTP/TOTP configured never renders those options
 * and never calls these endpoints.
 */
export const authClient = createAuthClient({
  baseURL: import.meta.env.VITE_BETTER_AUTH_URL || origin,
  basePath: '/api/better-auth',
  plugins: [twoFactorClient(), emailOTPClient(), phoneNumberClient()],
  // D2 admin gate: the backend rejects customer sessions minted on
  // admin-surface sign-in/OTP/2FA-verify paths (main.ts). Sent on every
  // BA call from the admin app; the gate only acts on sign-in paths.
  fetchOptions: {
    headers: { 'x-ecomate-surface': 'admin' },
  },
})
