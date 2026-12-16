import 'dotenv/config';
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import {
  customSession,
  emailOTP,
  phoneNumber,
  twoFactor,
} from 'better-auth/plugins';
import { passwordCompat } from './password-compat';
import {
  loadLoginMethods,
  sendOtpEmail,
  type ResolvedLoginMethods,
} from './login-methods';
import { sendSmsOtp } from './sms-sender';
import { baPrisma } from './prisma';
import { computeEffectivePermissions } from '../common/permissions/effective-permissions';
import {
  resolveSocialProviders,
  type ResolvedSocialProvider,
} from './social-providers';
import { resolveTrustedOrigins } from './trusted-origins';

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
  loginMethods?: ResolvedLoginMethods,
): Parameters<typeof betterAuth>[0] {
  // Plugin registration is config-gated (Q3): email OTP / phone OTP /
  // TOTP 2FA exist only when an admin enabled the method AND its BYO
  // delivery channel is configured. Defaults (static instance, fresh
  // deployment) are password + social only, exactly as before Phase 3.
  // Licence micros are enforced in main.ts before the BA handler runs
  // (the config layer has no FeatureFlagsService), so registering a
  // plugin here never by itself exposes an unlicensed method.
  const effective = loginMethods?.effective;
  const gatedPlugins: any[] = [];
  if (effective?.twoFactor) {
    gatedPlugins.push(
      twoFactor({
        issuer: 'EcoMate',
        // Prisma delegate for the plugin table (schema model
        // betterAuthTwoFactor, table "twoFactor").
        twoFactorTable: 'betterAuthTwoFactor',
        // MT parity: TOTP 6/30, backup 10x10 encrypted, account
        // lockout 10 -> 900s, enrolment verify required + trust-device
        // 30d are BA defaults, no emailed OTP second factor.
        totpOptions: { digits: 6, period: 30 },
        backupCodeOptions: { amount: 10, length: 10, storeBackupCodes: 'encrypted' },
        accountLockout: { enabled: true, maxFailedAttempts: 10, durationSeconds: 900 },
      }),
    );
  }
  if (effective?.emailOtp) {
    gatedPlugins.push(
      emailOTP({
        // MT parity: 6-digit, 900s, 5 attempts, encrypted storage,
        // rotate on resend.
        otpLength: 6,
        expiresIn: 900,
        allowedAttempts: 5,
        storeOTP: 'encrypted',
        resendStrategy: 'rotate',
        // OTP is a login method for existing accounts, not a second
        // registration door that bypasses phone capture / profile setup.
        disableSignUp: true,
        sendVerificationOTP: async ({ email, otp }) => {
          // User-exists gate before spending SMTP (MT parity): BA
          // already answers unknown emails with generic success and
          // normally never calls this; if a future BA does, stay silent
          // so the response never enumerates accounts.
          const existing = await baPrisma.betterAuthUser
            .findUnique({ where: { email }, select: { id: true } })
            .catch(() => null);
          if (!existing) return;
          // Not awaited by BA's caller contract advice: delivery runs
          // through the email queue (registered EmailService) or the
          // BYO SMTP fallback; failures are logged, never leaked as a
          // user-enumeration signal.
          sendOtpEmail(email, otp, loginMethods?.smtp ?? {}).catch((err) =>
            console.error('[BA] email OTP delivery failed', err),
          );
        },
      }),
    );
  }
  if (effective?.phoneOtp && loginMethods?.smsConfig) {
    const smsConfig = loginMethods.smsConfig;
    gatedPlugins.push(
      phoneNumber({
        // MT parity: 6-digit, 900s, 5 attempts, BD +880 validator, no
        // signUpOnVerification (unknown number never auto-creates an
        // account), no sendPasswordResetOTP (no SMS password reset —
        // the reset endpoint answers success sending nothing), no
        // requireVerification.
        otpLength: 6,
        expiresIn: 900,
        allowedAttempts: 5,
        phoneNumberValidator: async (phone: string) =>
          /^\+8801[3-9]\d{8}$/.test(phone),
        sendOTP: async ({ phoneNumber: phone, code }) => {
          // User-exists gate before SMS spend (MT sms-sender parity):
          // the plugin issues a code for any number, so only send when
          // a BA user actually holds this exact +880 number. Silent
          // no-send otherwise; the endpoint still answers success.
          const holder = await baPrisma.betterAuthUser
            .findFirst({ where: { phoneNumber: phone }, select: { id: true } })
            .catch(() => null);
          if (!holder) return;
          sendSmsOtp(smsConfig, phone, code).catch((err) =>
            console.error('[BA] phone OTP delivery failed', err),
          );
        },
      }),
    );
  }
  // Return type pinned to betterAuth's options so the literal below is
  // still checked contextually (additionalFields literal types etc.),
  // exactly as when it was passed inline to betterAuth().
  return {
    secret: secret || 'dev-secret-local-fallback-2026',
    basePath: '/api/better-auth',
    baseURL: process.env.BETTER_AUTH_URL || 'http://localhost:4000',
    // Production is multi-origin (storefront on the client domain,
    // admin./pos. subdomains), so a fresh admin sign-in carries an
    // Origin different from baseURL. Derive the trusted list from the
    // deployment's own configured URLs/domain — see trusted-origins.ts.
    // (A localhost-only list rejected every fresh production sign-in
    // with "Invalid origin"; existing sessions were unaffected.)
    trustedOrigins: resolveTrustedOrigins(),
    database: prismaAdapter(baPrisma, { provider: 'postgresql' }),
    emailAndPassword: {
      enabled: true,
      // SECURITY (2026-10-25): a password reset must kill every session —
      // otherwise a stolen session survives the victim's reset.
      revokeSessionsOnPasswordReset: true,
      // D1 dual-verify: bcrypt-shaped legacy hashes verify with
      // bcryptjs, BA scrypt hashes with BA; new hashes are always BA
      // scrypt, and a successful legacy login transparently re-hashes
      // (best-effort — see password-compat.ts).
      password: {
        hash: passwordCompat.hash,
        verify: passwordCompat.verify,
      },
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
              select: { status: true, lockoutUntil: true },
            });
            if (profile && profile.status !== 'active') {
              return false;
            }
            // D5 lockout gate: a locked account gets no session even
            // with the correct password / OTP, on every BA path
            // (password, email OTP, phone OTP, 2FA verify). Failed
            // password attempts are counted in main.ts; the counter
            // fields are shared with the legacy login.
            if (profile?.lockoutUntil && profile.lockoutUntil > new Date()) {
              return false;
            }
          },
        },
      },
      account: {
        delete: {
          // MT H4 guard: email-OTP sign-in on an emailVerified:false
          // user makes BA delete every account row (incl. credential)
          // + all sessions (revokeUnprovenAccountAccess). Block that
          // deletion on the OTP sign-in path only, for unverified
          // users holding a credential account — OTP sign-in then
          // answers 403 EMAIL_NOT_VERIFIED and the password survives.
          before: async (account: any, ctx: any) => {
            if (ctx?.path !== '/sign-in/email-otp') return;
            const user = await baPrisma.betterAuthUser
              .findUnique({
                where: { id: account.userId },
                select: { id: true, emailVerified: true },
              })
              .catch(() => null);
            if (!user || user.emailVerified) return;
            const credential = await baPrisma.betterAuthAccount
              .findFirst({
                where: { userId: user.id, providerId: 'credential' },
                select: { id: true },
              })
              .catch(() => null);
            if (!credential) return;
            throw APIError.from('FORBIDDEN', {
              code: 'EMAIL_NOT_VERIFIED',
              message:
                'Email not verified. OTP sign-in is disabled until the email is verified — sign in with your password or reset it first; your password account is unchanged.',
            });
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
      ...gatedPlugins,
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
  const [{ providers, fingerprint }, loginMethods] = await Promise.all([
    resolveSocialProviders(),
    loadLoginMethods(),
  ]);
  // Social-provider changes AND login-method changes (toggles, BYO
  // SMS/SMTP configuration) rebuild the instance, so enabling a method
  // in Settings takes effect without a restart.
  const combined = `${fingerprint}:${loginMethods.fingerprint}`;
  if (cachedAuth && combined === cachedFingerprint) {
    return cachedAuth;
  }
  cachedAuth = betterAuth(
    buildAuthOptions(toSocialProvidersRecord(providers), loginMethods),
  );
  cachedFingerprint = combined;
  return cachedAuth;
}
