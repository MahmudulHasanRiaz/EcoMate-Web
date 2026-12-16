import {
  classifyGatedBaPath,
  featureLicensed,
  isPasswordSignInPath,
  parseLoginMethodsSettings,
  resolveLoginMethodsFromRows,
} from './login-methods';
import { checkAdminSurfaceGate } from './admin-role-gate';
import { encryptAuthSecret } from '../auth-settings/crypto';

describe('login-methods settings resolution', () => {
  it('defaults to password + social only (pre-Phase-3 behaviour)', () => {
    const resolved = resolveLoginMethodsFromRows([]);
    expect(resolved.effective).toEqual({
      password: true,
      social: true,
      emailOtp: false,
      phoneOtp: false,
      twoFactor: false,
    });
  });

  it('password can never be disabled through settings', () => {
    const settings = parseLoginMethodsSettings(
      JSON.stringify({ password: false, emailOtp: true }),
    );
    expect(settings.password).toBe(true);
    expect(settings.emailOtp).toBe(true);
  });

  it('email OTP needs enable AND BYO SMTP configuration', () => {
    const enabledOnly = resolveLoginMethodsFromRows([
      {
        key: 'auth_login_methods',
        value: JSON.stringify({ emailOtp: true }),
      },
    ]);
    expect(enabledOnly.effective.emailOtp).toBe(false);

    const configured = resolveLoginMethodsFromRows([
      {
        key: 'auth_login_methods',
        value: JSON.stringify({ emailOtp: true }),
      },
      { key: 'smtp_host', value: 'smtp.example.com' },
    ]);
    expect(configured.effective.emailOtp).toBe(true);
  });

  it('phone OTP needs enable AND known-provider SMS credentials', () => {
    const base = [
      {
        key: 'auth_login_methods',
        value: JSON.stringify({ phoneOtp: true }),
      },
    ];
    expect(resolveLoginMethodsFromRows(base).effective.phoneOtp).toBe(false);

    const unknownProvider = resolveLoginMethodsFromRows([
      ...base,
      { key: 'auth_sms_provider', value: 'custom-http' },
      { key: 'auth_sms_api_key', value: encryptAuthSecret('key') },
      { key: 'auth_sms_sender_id', value: 'EcoMate' },
    ]);
    expect(unknownProvider.effective.phoneOtp).toBe(false);

    const configured = resolveLoginMethodsFromRows([
      ...base,
      { key: 'auth_sms_provider', value: 'bulksmsbd' },
      { key: 'auth_sms_api_key', value: encryptAuthSecret('key') },
      { key: 'auth_sms_sender_id', value: 'EcoMate' },
    ]);
    expect(configured.effective.phoneOtp).toBe(true);
    expect(configured.smsConfig?.apiKey).toBe('key');

    // MT list: mimsms needs username, automas needs public https
    // endpoint, ummahhostbd is docs-pending and never configured.
    const mimsmsNoUser = resolveLoginMethodsFromRows([
      ...base,
      { key: 'auth_sms_provider', value: 'mimsms' },
      { key: 'auth_sms_api_key', value: encryptAuthSecret('key') },
      { key: 'auth_sms_sender_id', value: 'EcoMate' },
    ]);
    expect(mimsmsNoUser.effective.phoneOtp).toBe(false);
    const mimsms = resolveLoginMethodsFromRows([
      ...base,
      { key: 'auth_sms_provider', value: 'mimsms' },
      { key: 'auth_sms_api_key', value: encryptAuthSecret('key') },
      { key: 'auth_sms_sender_id', value: 'EcoMate' },
      { key: 'auth_sms_username', value: 'panel@example.com' },
    ]);
    expect(mimsms.effective.phoneOtp).toBe(true);
    const ummah = resolveLoginMethodsFromRows([
      ...base,
      { key: 'auth_sms_provider', value: 'ummahhostbd' },
      { key: 'auth_sms_api_key', value: encryptAuthSecret('key') },
      { key: 'auth_sms_sender_id', value: 'EcoMate' },
    ]);
    expect(ummah.effective.phoneOtp).toBe(false);
  });

  it('twoFactor needs only the toggle (TOTP has no delivery channel)', () => {
    const resolved = resolveLoginMethodsFromRows([
      {
        key: 'auth_login_methods',
        value: JSON.stringify({ twoFactor: true }),
      },
    ]);
    expect(resolved.effective.twoFactor).toBe(true);
  });

  it('corrupt settings JSON falls back to defaults (fail closed)', () => {
    const resolved = resolveLoginMethodsFromRows([
      { key: 'auth_login_methods', value: '{broken' },
    ]);
    expect(resolved.effective.emailOtp).toBe(false);
    expect(resolved.effective.password).toBe(true);
  });
});

describe('gated BA path classification (method disabled -> rejected)', () => {
  it('classifies plugin paths to their method + licence feature', () => {
    expect(classifyGatedBaPath('/api/better-auth/sign-in/email-otp')).toEqual({
      method: 'emailOtp',
      feature: 'email_otp_login',
    });
    expect(
      classifyGatedBaPath('/api/better-auth/email-otp/send-verification-otp'),
    ).toEqual({ method: 'emailOtp', feature: 'email_otp_login' });
    expect(
      classifyGatedBaPath('/api/better-auth/phone-number/send-otp'),
    ).toEqual({ method: 'phoneOtp', feature: 'phone_otp_login' });
    expect(classifyGatedBaPath('/api/better-auth/two-factor/enable')).toEqual({
      method: 'twoFactor',
      feature: 'two_factor_auth',
    });
  });

  it('password/social/session paths are not gated', () => {
    expect(classifyGatedBaPath('/api/better-auth/sign-in/email')).toBeNull();
    expect(classifyGatedBaPath('/api/better-auth/sign-in/social')).toBeNull();
    expect(classifyGatedBaPath('/api/better-auth/get-session')).toBeNull();
    expect(isPasswordSignInPath('/api/better-auth/sign-in/email')).toBe(true);
    expect(isPasswordSignInPath('/api/better-auth/sign-in/email-otp')).toBe(
      false,
    );
  });

  it('featureLicensed honours the demo SKIP_LICENSE_CHECK opt-out', () => {
    const original = process.env.SKIP_LICENSE_CHECK;
    delete process.env.SKIP_LICENSE_CHECK;
    expect(featureLicensed(() => false, 'email_otp_login')).toBe(false);
    expect(featureLicensed(() => true, 'email_otp_login')).toBe(true);
    process.env.SKIP_LICENSE_CHECK = 'true';
    expect(featureLicensed(() => false, 'email_otp_login')).toBe(true);
    if (original === undefined) delete process.env.SKIP_LICENSE_CHECK;
    else process.env.SKIP_LICENSE_CHECK = original;
  });
});

describe('admin customer role gate (D2)', () => {
  const deps = (role: string) => ({
    findProfileRole: jest.fn(async () => role),
    deleteSessionByToken: jest.fn(async () => undefined),
  });

  it('rejects a customer on the admin surface and revokes the session', async () => {
    const d = deps('customer');
    const result = await checkAdminSurfaceGate(d, {
      surface: 'admin',
      pathname: '/api/better-auth/sign-in/email',
      status: 200,
      body: { user: { id: 'ba-1' }, token: 'session-token' },
    });
    expect(result.reject).toBe(true);
    expect(d.deleteSessionByToken).toHaveBeenCalledWith('session-token');
  });

  it('allows staff on the admin surface', async () => {
    const result = await checkAdminSurfaceGate(deps('admin'), {
      surface: 'admin',
      pathname: '/api/better-auth/sign-in/email',
      status: 200,
      body: { user: { id: 'ba-1' }, token: 'session-token' },
    });
    expect(result.reject).toBe(false);
  });

  it('allows customers on the storefront (no admin header)', async () => {
    const result = await checkAdminSurfaceGate(deps('customer'), {
      surface: undefined,
      pathname: '/api/better-auth/sign-in/email',
      status: 200,
      body: { user: { id: 'ba-1' }, token: 'session-token' },
    });
    expect(result.reject).toBe(false);
  });

  it('does not gate the 2FA redirect, but gates the verify that mints the session', async () => {
    const redirect = await checkAdminSurfaceGate(deps('customer'), {
      surface: 'admin',
      pathname: '/api/better-auth/sign-in/email',
      status: 200,
      body: { user: { id: 'ba-1' }, twoFactorRedirect: true },
    });
    expect(redirect.reject).toBe(false);

    const verify = await checkAdminSurfaceGate(deps('customer'), {
      surface: 'admin',
      pathname: '/api/better-auth/two-factor/verify-totp',
      status: 200,
      body: { user: { id: 'ba-1' }, token: 'session-token' },
    });
    expect(verify.reject).toBe(true);
  });
});
