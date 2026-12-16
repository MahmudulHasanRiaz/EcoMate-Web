// Admin customer rejection under Better Auth (PLAN.md §5, decision D2).
//
// Legacy `POST /auth/admin-login` rejects role 'customer' with 403 and
// revokes the just-minted refresh token. BA has no "reject this role at
// sign-in" hook, so the admin surface marks its sign-in requests with
// `x-ecomate-surface: admin` (WS-C frontend wiring) and main.ts applies
// this gate to the BA response: a customer who authenticated correctly
// still gets no usable session in the admin application — the session
// row BA just created is deleted and the response is replaced with 403.
// The same customer can still sign in to the storefront (no header).
//
// The gate also runs on the second-factor verify paths: with TOTP
// enabled the session is only minted there, so gating sign-in alone
// would let a customer through the 2FA door.
import { baPrisma } from './prisma';

export const ADMIN_SURFACE_HEADER = 'x-ecomate-surface';
export const ADMIN_CUSTOMER_REJECTION_MESSAGE =
  'You are signed in with a customer account. Customer accounts cannot access the admin application.';

const GATED_PATHS = new Set([
  '/sign-in/email',
  '/sign-in/email-otp',
  '/sign-in/phone-number',
  '/phone-number/verify',
  '/two-factor/verify-totp',
  '/two-factor/verify-otp',
  '/two-factor/verify-backup-code',
]);

export function isAdminGatedBaPath(pathname: string): boolean {
  return GATED_PATHS.has(pathname.replace(/^\/api\/better-auth/, ''));
}

export interface AdminGateDeps {
  findProfileRole(baUserId: string): Promise<string | null>;
  deleteSessionByToken(token: string): Promise<void>;
}

export function defaultAdminGateDeps(): AdminGateDeps {
  return {
    findProfileRole: async (baUserId) => {
      const profile = await baPrisma.userProfile.findFirst({
        where: { betterAuthUserId: baUserId },
        select: { role: true },
      });
      if (profile) return profile.role;
      // No linked profile yet (fresh BA sign-up): BA forces role
      // 'customer' at creation, so fall back to the BA user role.
      const baUser = await baPrisma.betterAuthUser.findUnique({
        where: { id: baUserId },
        select: { role: true },
      });
      return baUser?.role ?? 'customer';
    },
    deleteSessionByToken: async (token) => {
      await baPrisma.betterAuthSession.deleteMany({ where: { token } });
    },
  };
}

/**
 * Decide whether a successful BA sign-in response must be rejected for
 * the admin surface. `body` is the parsed BA JSON response; a response
 * without a user (e.g. twoFactorRedirect) is not gated here — the
 * verify path that finally mints the session is.
 */
export async function checkAdminSurfaceGate(
  deps: AdminGateDeps,
  input: {
    surface: string | undefined;
    pathname: string;
    status: number;
    body: unknown;
  },
): Promise<{ reject: boolean; reason?: string }> {
  if (input.surface !== 'admin') return { reject: false };
  if (input.status !== 200) return { reject: false };
  if (!isAdminGatedBaPath(input.pathname)) return { reject: false };

  const body = input.body as
    | { user?: { id?: string }; token?: string; twoFactorRedirect?: boolean }
    | null
    | undefined;
  if (!body?.user?.id || body.twoFactorRedirect) return { reject: false };

  const role = await deps.findProfileRole(body.user.id);
  if (role !== 'customer') return { reject: false };

  // Revoke the just-minted session so the rejected customer is left
  // with no usable credentials (legacy adminLogin parity).
  if (body.token) {
    await deps.deleteSessionByToken(body.token).catch(() => undefined);
  }
  return { reject: true, reason: ADMIN_CUSTOMER_REJECTION_MESSAGE };
}
