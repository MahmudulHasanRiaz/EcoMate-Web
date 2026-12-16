// Login-methods settings (Phase 3, Q3 + Q-C BYO principle).
//
// Which sign-in methods a deployment offers is admin-configured, stored
// in SystemSetting rows (the existing settings pattern — same table the
// SMTP settings use), and resolved here so every consumer agrees:
//   - auth.config.ts getAuth()  -> which BA plugins are registered
//   - main.ts BA hijack         -> licence + method gate per BA path
//   - login-methods.controller  -> public enabled-methods + admin CRUD
//
// Defaults preserve today's behaviour exactly: password + social ON,
// email OTP / phone OTP / TOTP 2FA OFF until an admin enables them AND
// the delivery channel is configured (BYO SMTP for email OTP, BYO
// known-provider SMS for phone OTP). Password can never be switched off
// here — it is the recovery path for every other method, and disabling
// it could lock every admin out of a client deployment.
//
// Licence gating is NOT resolved in this module (the BA config layer has
// no Nest DI / FeatureFlagsService). Callers that have it (controller,
// main.ts) combine `effectiveLoginMethods()` with the licence check;
// plugin registration alone never exposes a method, because main.ts
// rejects unlicensed/disabled plugin paths before the BA handler runs.
import { createHash } from 'crypto';
import { baPrisma } from './prisma';
import { decryptAuthSecret, encryptAuthSecret } from '../auth-settings/crypto';
import { isSmsConfigured, type SmsConfig, type SmsProviderId } from './sms-sender';

export const LOGIN_METHODS_SETTING_KEY = 'auth_login_methods';
export const SMS_SETTING_KEYS = {
  provider: 'auth_sms_provider',
  apiKey: 'auth_sms_api_key',
  username: 'auth_sms_username',
  senderId: 'auth_sms_sender_id',
  endpoint: 'auth_sms_endpoint',
} as const;
export const SMTP_SETTING_KEYS = [
  'smtp_host',
  'smtp_port',
  'smtp_user',
  'smtp_pass',
  'smtp_from_email',
  'smtp_from_name',
] as const;

export const LOGIN_METHODS_ALL_KEYS: string[] = [
  LOGIN_METHODS_SETTING_KEY,
  ...Object.values(SMS_SETTING_KEYS),
  ...SMTP_SETTING_KEYS,
];

export interface LoginMethodsSettings {
  /** Always true — see module header. Stored for explicitness only. */
  password: true;
  social: boolean;
  emailOtp: boolean;
  phoneOtp: boolean;
  twoFactor: boolean;
}

export const DEFAULT_LOGIN_METHODS: LoginMethodsSettings = {
  password: true,
  social: true,
  emailOtp: false,
  phoneOtp: false,
  twoFactor: false,
};

export interface ResolvedLoginMethods {
  settings: LoginMethodsSettings;
  /** Delivery-channel configuration present (BYO credentials). */
  emailConfigured: boolean;
  smsConfigured: boolean;
  smsConfig: SmsConfig | null;
  smtp: Record<string, string>;
  /**
   * Enabled AND configured. Licence is applied by the caller.
   * twoFactor needs no delivery channel (TOTP + backup codes only,
   * MT parity — no emailed second factor).
   */
  effective: {
    password: true;
    social: boolean;
    emailOtp: boolean;
    phoneOtp: boolean;
    twoFactor: boolean;
  };
  fingerprint: string;
}

/** Pure settings parse — unit-tested without a database. */
export function parseLoginMethodsSettings(
  raw: string | null | undefined,
): LoginMethodsSettings {
  if (!raw) return { ...DEFAULT_LOGIN_METHODS };
  try {
    const parsed = JSON.parse(raw) as Partial<LoginMethodsSettings>;
    return {
      password: true,
      social: parsed.social !== false,
      emailOtp: parsed.emailOtp === true,
      phoneOtp: parsed.phoneOtp === true,
      twoFactor: parsed.twoFactor === true,
    };
  } catch {
    return { ...DEFAULT_LOGIN_METHODS };
  }
}

export function resolveLoginMethodsFromRows(
  rows: { key: string; value: string }[],
): ResolvedLoginMethods {
  const map: Record<string, string> = {};
  for (const row of rows) map[row.key] = row.value;

  const settings = parseLoginMethodsSettings(map[LOGIN_METHODS_SETTING_KEY]);

  const smtp: Record<string, string> = {};
  for (const key of SMTP_SETTING_KEYS) {
    if (map[key]) smtp[key] = map[key];
  }
  const emailConfigured = !!smtp['smtp_host'];

  const smsCandidate: Partial<SmsConfig> = {
    provider: (map[SMS_SETTING_KEYS.provider] || '') as SmsProviderId,
    apiKey: map[SMS_SETTING_KEYS.apiKey]
      ? decryptAuthSecret(map[SMS_SETTING_KEYS.apiKey])
      : '',
    username: map[SMS_SETTING_KEYS.username] || '',
    senderId: map[SMS_SETTING_KEYS.senderId] || '',
    endpoint: map[SMS_SETTING_KEYS.endpoint] || '',
  };
  const smsConfig = isSmsConfigured(smsCandidate) ? smsCandidate : null;

  const effective = {
    password: true as const,
    social: settings.social,
    emailOtp: settings.emailOtp && emailConfigured,
    phoneOtp: settings.phoneOtp && !!smsConfig,
    twoFactor: settings.twoFactor,
  };

  // Fingerprint drives getAuth() rebuilds (same pattern as social
  // providers). Only presence/shape of secrets is hashed, never values.
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        settings,
        emailConfigured,
        smsProvider: smsConfig?.provider ?? null,
        smsSender: smsConfig?.senderId ?? null,
        smsUsername: smsConfig?.username ?? null,
        smsEndpoint: smsConfig?.endpoint ?? null,
        smsKeyPresent: !!smsConfig?.apiKey,
        smtpHost: smtp['smtp_host'] ?? null,
      }),
    )
    .digest('hex');

  return {
    settings,
    emailConfigured,
    smsConfigured: !!smsConfig,
    smsConfig,
    smtp,
    effective,
    fingerprint,
  };
}

export async function loadLoginMethods(): Promise<ResolvedLoginMethods> {
  try {
    const rows = await baPrisma.systemSetting.findMany({
      where: { key: { in: LOGIN_METHODS_ALL_KEYS } },
      select: { key: true, value: true },
    });
    return resolveLoginMethodsFromRows(rows ?? []);
  } catch {
    // A database failure must never take down the auth handler, and must
    // fail CLOSED for OTP/2FA: defaults are password + social only.
    return resolveLoginMethodsFromRows([]);
  }
}

/** Licence feature key per gated method (catalogue group Q). */
export const LOGIN_METHOD_FEATURES = {
  emailOtp: 'email_otp_login',
  phoneOtp: 'phone_otp_login',
  twoFactor: 'two_factor_auth',
} as const;

/**
 * Demo/dev testability (Phase 0 grandfather pattern): the FeatureGuard
 * already honours SKIP_LICENSE_CHECK=true as an explicit operator
 * opt-out; mirror it here so a demo deployment can exercise OTP/2FA
 * before a licence carrying the new micros is issued. Production
 * clients simply never set the flag.
 */
export function featureLicensed(
  canUse: (key: string) => boolean,
  featureKey: string,
): boolean {
  if (process.env.SKIP_LICENSE_CHECK === 'true') return true;
  return canUse(featureKey);
}

export type GatedBaPath =
  | { method: 'emailOtp'; feature: string }
  | { method: 'phoneOtp'; feature: string }
  | { method: 'twoFactor'; feature: string }
  | null;

/**
 * Classify a Better Auth request path that belongs to a gated plugin.
 * The BA handler runs hijacked in main.ts, outside Nest guards, so this
 * classification is what lets main.ts enforce licence + settings there.
 */
export function classifyGatedBaPath(pathname: string): GatedBaPath {
  const path = pathname.replace(/^\/api\/better-auth/, '');
  if (
    path.startsWith('/email-otp/') ||
    path === '/sign-in/email-otp' ||
    path === '/forget-password/email-otp' ||
    path === '/reset-password/email-otp'
  ) {
    return { method: 'emailOtp', feature: LOGIN_METHOD_FEATURES.emailOtp };
  }
  if (path.startsWith('/phone-number/') || path === '/sign-in/phone-number') {
    return { method: 'phoneOtp', feature: LOGIN_METHOD_FEATURES.phoneOtp };
  }
  if (path.startsWith('/two-factor/')) {
    return { method: 'twoFactor', feature: LOGIN_METHOD_FEATURES.twoFactor };
  }
  return null;
}

/** Paths whose success/failure feeds the shared lockout counter (D5). */
export function isPasswordSignInPath(pathname: string): boolean {
  const path = pathname.replace(/^\/api\/better-auth/, '');
  return path === '/sign-in/email' || path === '/sign-in/phone-number';
}

// ---------------------------------------------------------------------------
// OTP email delivery. The BA config layer cannot use Nest DI, so the
// Nest side registers the real EmailService sender at boot
// (better-auth.module.ts); until then — and in tests — delivery falls
// back to a direct nodemailer transport built from the same BYO smtp_*
// SystemSetting rows the email queue processor reads. Either way the
// client's own SMTP sends the code; there is no central relay (Q-C5).
// ---------------------------------------------------------------------------

export type OtpEmailSender = (email: string, otp: string) => Promise<void>;

let registeredOtpEmailSender: OtpEmailSender | null = null;

export function registerOtpEmailSender(sender: OtpEmailSender | null): void {
  registeredOtpEmailSender = sender;
}

export async function sendOtpEmail(
  email: string,
  otp: string,
  smtp: Record<string, string>,
): Promise<void> {
  if (registeredOtpEmailSender) {
    await registeredOtpEmailSender(email, otp);
    return;
  }
  if (!smtp['smtp_host']) {
    throw new Error('SMTP is not configured for email OTP');
  }
  const nodemailer = await import('nodemailer');
  const transporter = nodemailer.createTransport({
    host: smtp['smtp_host'],
    port: parseInt(smtp['smtp_port'] || '587', 10),
    secure: smtp['smtp_port'] === '465',
    auth: smtp['smtp_user']
      ? { user: smtp['smtp_user'], pass: smtp['smtp_pass'] || '' }
      : undefined,
  });
  const from = smtp['smtp_from_email']
    ? smtp['smtp_from_name']
      ? `"${smtp['smtp_from_name']}" <${smtp['smtp_from_email']}>`
      : smtp['smtp_from_email']
    : smtp['smtp_user'] || 'no-reply@localhost';
  await transporter.sendMail({
    from,
    to: email,
    subject: 'Your EcoMate login code',
    text: `Your login code is ${otp}. It expires in 15 minutes.`,
    html: `<p>Your login code is: <strong>${otp}</strong></p><p>It expires in 15 minutes.</p>`,
  });
}

export { encryptAuthSecret };
