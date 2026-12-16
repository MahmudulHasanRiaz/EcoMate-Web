import { createAuthClient } from "better-auth/client";
import {
  twoFactorClient,
  emailOTPClient,
  phoneNumberClient,
} from "better-auth/client/plugins";

const baseURL =
  typeof window !== "undefined"
    ? window.location.origin
    : (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/api$/, "");

/**
 * Better Auth client (Phase 3: email/password + OTP + TOTP join the
 * existing social path on this client). Whether OTP is offered is
 * decided by GET /auth/login-methods — see lib/login-methods.ts.
 */
export const authClient = createAuthClient({
  baseURL,
  basePath: "/api/better-auth",
  plugins: [twoFactorClient(), emailOTPClient(), phoneNumberClient()],
});
