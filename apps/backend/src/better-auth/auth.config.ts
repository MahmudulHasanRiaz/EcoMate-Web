import 'dotenv/config';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { customSession } from 'better-auth/plugins';
import { baPrisma } from './prisma';
import { computeEffectivePermissions } from '../common/permissions/effective-permissions';
import {
  resolveSocialProviders,
  type ResolvedSocialProvider,
} from './social-providers';

const secret = process.env.BETTER_AUTH_SECRET;
if (!secret) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'BETTER_AUTH_SECRET is required in production. Set it via environment variables.',
    );
  }
  console.warn('[BA] BETTER_AUTH_SECRET not set — using dev fallback. Set in .env for production.');
}

type SocialProvidersRecord = {
  google?: { clientId: string; clientSecret: string };
  github?: { clientId: string; clientSecret: string };
  facebook?: { clientId: string; clientSecret: string };
};

/**
 * The pre-existing env-only provider mapping, unchanged. It still backs
 * the static `auth` instance below (session validation in guards and the
 * change-password/change-email sync in main.ts), where the provider
 * credentials are irrelevant.
 */
function envSocialProvidersRecord(): SocialProvidersRecord {
  return {
    google: {
      clientId: process.env.AUTH_GOOGLE_ID || '',
      clientSecret: process.env.AUTH_GOOGLE_SECRET || '',
    },
    github: {
      clientId: process.env.AUTH_GITHUB_ID || '',
      clientSecret: process.env.AUTH_GITHUB_SECRET || '',
    },
    facebook: {
      clientId: process.env.AUTH_FACEBOOK_ID || '',
      clientSecret: process.env.AUTH_FACEBOOK_SECRET || '',
    },
  };
}

function toSocialProvidersRecord(
  providers: ResolvedSocialProvider[],
): SocialProvidersRecord {
  const record: SocialProvidersRecord = {};
  for (const p of providers) {
    record[p.id] = { clientId: p.clientId, clientSecret: p.clientSecret };
  }
  return record;
}

function buildAuthOptions(
  socialProviders: SocialProvidersRecord,
): Parameters<typeof betterAuth>[0] {
  // Return type pinned to betterAuth's options so the literal below is
  // still checked contextually (additionalFields literal types etc.),
  // exactly as when it was passed inline to betterAuth().
  return {
    secret: secret || 'dev-secret-local-fallback-2026',
    basePath: '/api/better-auth',
    baseURL: process.env.BETTER_AUTH_URL || 'http://localhost:4000',
    // Dev-only: SPA origins proxied to this API. Production is same-origin;
    // this list only relaxes CSRF origin checks for the local dev frontends.
    trustedOrigins: [
      'http://localhost:3000',
      'http://localhost:5173',
      'http://localhost:4000',
    ],
    database: prismaAdapter(baPrisma, { provider: 'postgresql' }),
    emailAndPassword: {
      enabled: true,
      // SECURITY (2026-10-25): a password reset must kill every session —
      // otherwise a stolen session survives the victim's reset.
      revokeSessionsOnPasswordReset: true,
    },
    socialProviders,
    advanced: {
      database: {
        generateId: false,
      },
    },
    user: {
      modelName: 'betterAuthUser',
      additionalFields: {
        // SECURITY (2026-10-25): privilege fields are NEVER client input.
        // `input: false` removes them from the sign-up/update input schema,
        // so a guest can no longer self-assign role:"superadmin" through
        // /api/better-auth/*. The databaseHooks below are the second layer:
        // even if a future better-auth version re-admits the fields, the
        // values are forced/stripped server-side before the write.
        role: { type: 'string', required: false, defaultValue: 'customer', input: false },
        override_permissions: { type: 'string[]', required: false, input: false },
        denied_permissions: { type: 'string[]', required: false, input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => ({
            data: {
              ...user,
              role: 'customer',
              override_permissions: [],
              denied_permissions: [],
            },
          }),
        },
        update: {
          before: async (user) => {
            const {
              role: _role,
              override_permissions: _override,
              denied_permissions: _denied,
              ...rest
            } = user as Record<string, unknown>;
            return { data: rest };
          },
        },
      },
      session: {
        create: {
          // The BA sign-in endpoints bypass the Nest guards, so account
          // status is enforced here at session creation: a linked profile
          // that is not active gets no session. No linked profile (fresh
          // BA-only/social sign-up) is allowed — the Nest guard auto-creates
          // an active profile for it on first API request.
          before: async (session) => {
            const profile = await baPrisma.userProfile.findFirst({
              where: { betterAuthUserId: session.userId },
              select: { status: true },
            });
            if (profile && profile.status !== 'active') {
              return false;
            }
          },
        },
      },
    },
    account: { modelName: 'betterAuthAccount' },
    session: {
      modelName: 'betterAuthSession',
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: {
        enabled: true,
        maxAge: 5 * 60,
      },
    },
    verification: { modelName: 'betterAuthVerification' },
    plugins: [
      customSession(async ({ user, session }) => {
        try {
          let permissions: string[] = [];
          let customerProfileId: string | undefined;
          let employeeId: string | undefined;

          const role = (user as any).role || 'customer';
          const overridePerms: string[] =
            (user as any).override_permissions || [];
          const deniedPerms: string[] =
            (user as any).denied_permissions || [];

          // Preset supremacy (owner 2026-10-24): the employee link is fetched
          // for admins too — an admin's linked preset now wins over the old
          // "admin = all". Superadmin stays all-open inside the computation.
          let employeeLink: { accessPresetId?: string | null; accessPreset?: { permissions: string[] } | null } | null = null;
          if (role !== 'customer') {
            const emp = await baPrisma.employee.findUnique({
              where: { betterAuthUserId: user.id },
              include: { accessPreset: true },
            });
            if (emp) {
              employeeId = emp.id;
              employeeLink = emp;
            }
          }

          permissions = computeEffectivePermissions({
            role,
            employeeLink,
            overridePermissions: overridePerms,
            deniedPermissions: deniedPerms,
          });

          if (role === 'customer') {
            const profile = await baPrisma.customerProfile.findUnique({
              where: { betterAuthUserId: user.id },
            });
            if (profile) {
              customerProfileId = profile.id;
            }
          }

          return {
            user: {
              ...user,
              role,
              permissions,
              customerProfileId,
              employeeId,
            },
            session,
          };
        } catch (error) {
          console.error('[BA] customSession error:', error);
          return {
            user: { ...user, role: 'customer', permissions: [] },
            session,
          };
        }
      }),
    ],
  };
}

export const auth = betterAuth(buildAuthOptions(envSocialProvidersRecord()));

// ---------------------------------------------------------------------------
// Dynamic (Settings-driven) instance — the OAuth sign-in path.
//
// `auth` above is built once at import time, so it can only ever see env
// vars. Admin Settings rows are written at runtime, so the request handler
// in main.ts must use `getAuth()` instead: it re-reads the Settings rows on
// every call (one tiny `authSettings.findMany`, ≤3 rows) and rebuilds the
// Better Auth instance only when the fingerprint of those rows changes —
// so enabling/rotating/disabling a provider in Settings takes effect
// without a restart, and the steady-state cost is one cheap query.
//
// The two instances share secret, database, session tables and the
// customSession plugin, so a session created by the dynamic instance
// validates identically under the static `auth` used by the dual-mode
// guard and the change-password/change-email sync. Only the OAuth dance
// itself depends on the provider credentials, and that always runs
// through the dynamic instance.
// ---------------------------------------------------------------------------
let cachedAuth: ReturnType<typeof betterAuth> | undefined;
let cachedFingerprint = '';

export async function getAuth(): Promise<ReturnType<typeof betterAuth>> {
  const { providers, fingerprint } = await resolveSocialProviders();
  if (cachedAuth && fingerprint === cachedFingerprint) {
    return cachedAuth;
  }
  cachedAuth = betterAuth(
    buildAuthOptions(toSocialProvidersRecord(providers)),
  );
  cachedFingerprint = fingerprint;
  return cachedAuth;
}
