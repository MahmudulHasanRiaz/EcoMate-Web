jest.mock('better-auth', () => ({
  betterAuth: jest.fn((options: any) => ({ options, api: {} })),
}));

jest.mock('better-auth/adapters/prisma', () => ({
  prismaAdapter: jest.fn(() => ({})),
}));

jest.mock('better-auth/plugins', () => ({
  customSession: jest.fn(() => ({ id: 'custom-session' })),
}));

jest.mock('./prisma', () => ({
  baPrisma: {
    userProfile: { findFirst: jest.fn() },
    employee: { findUnique: jest.fn() },
    customerProfile: { findUnique: jest.fn() },
    authSettings: { findMany: jest.fn() },
  },
}));

import { betterAuth } from 'better-auth';
import { baPrisma } from './prisma';
import { encryptAuthSecret } from '../auth-settings/crypto';
import {
  resolveSocialProvidersFromRows,
  resolveSocialProviders,
  type StoredAuthSettingRow,
} from './social-providers';
import { getAuth } from './auth.config';

const findMany = baPrisma.authSettings.findMany as jest.Mock;
const betterAuthMock = betterAuth as jest.Mock;

const ENV_KEYS = [
  'AUTH_GOOGLE_ID',
  'AUTH_GOOGLE_SECRET',
  'AUTH_GITHUB_ID',
  'AUTH_GITHUB_SECRET',
  'AUTH_FACEBOOK_ID',
  'AUTH_FACEBOOK_SECRET',
  'ENCRYPTION_KEY',
] as const;

const savedEnv: Record<string, string | undefined> = {};

function setEnv(patch: Record<string, string>) {
  for (const [k, v] of Object.entries(patch)) process.env[k] = v;
}

function row(
  providerName: string,
  isEnabled: boolean,
  clientId: string | null,
  clientSecret: string | null,
): StoredAuthSettingRow {
  return { providerName, isEnabled, clientId, clientSecret };
}

describe('resolveSocialProvidersFromRows — Settings/env precedence', () => {
  beforeEach(() => {
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  it('a complete enabled Settings row wins over env credentials', () => {
    setEnv({ AUTH_GOOGLE_ID: 'env-id', AUTH_GOOGLE_SECRET: 'env-secret' });
    const out = resolveSocialProvidersFromRows([
      row('google', true, 'settings-id', 'settings-secret'),
    ]);
    expect(out).toEqual([
      {
        id: 'google',
        clientId: 'settings-id',
        clientSecret: 'settings-secret',
        source: 'settings',
      },
    ]);
  });

  it('a disabled Settings row keeps the provider off even when env is set', () => {
    setEnv({ AUTH_GOOGLE_ID: 'env-id', AUTH_GOOGLE_SECRET: 'env-secret' });
    expect(
      resolveSocialProvidersFromRows([
        row('google', false, 'settings-id', 'settings-secret'),
      ]),
    ).toEqual([]);
  });

  it('an enabled Settings row with a missing secret keeps the provider off (no env fallback)', () => {
    setEnv({ AUTH_GOOGLE_ID: 'env-id', AUTH_GOOGLE_SECRET: 'env-secret' });
    expect(
      resolveSocialProvidersFromRows([row('google', true, 'settings-id', '')]),
    ).toEqual([]);
    expect(
      resolveSocialProvidersFromRows([row('google', true, '', 'settings-secret')]),
    ).toEqual([]);
  });

  it('with no Settings row, complete env credentials enable the provider', () => {
    setEnv({ AUTH_GITHUB_ID: 'env-id', AUTH_GITHUB_SECRET: 'env-secret' });
    expect(resolveSocialProvidersFromRows([])).toEqual([
      {
        id: 'github',
        clientId: 'env-id',
        clientSecret: 'env-secret',
        source: 'env',
      },
    ]);
  });

  it('with no Settings row and incomplete env, the provider stays off', () => {
    setEnv({ AUTH_FACEBOOK_ID: 'env-id' });
    expect(resolveSocialProvidersFromRows([])).toEqual([]);
  });

  it('ignores rows for unknown providers', () => {
    expect(
      resolveSocialProvidersFromRows([
        row('apple', true, 'x', 'y'),
        row('google', true, 'g-id', 'g-secret'),
      ]),
    ).toEqual([
      {
        id: 'google',
        clientId: 'g-id',
        clientSecret: 'g-secret',
        source: 'settings',
      },
    ]);
  });

  it('decrypts encrypted Settings values (round-trip through the shared crypto)', () => {
    setEnv({ ENCRYPTION_KEY: 'spec-encryption-key' });
    const out = resolveSocialProvidersFromRows([
      row(
        'google',
        true,
        encryptAuthSecret('cipher-id'),
        encryptAuthSecret('cipher-secret'),
      ),
    ]);
    expect(out).toEqual([
      {
        id: 'google',
        clientId: 'cipher-id',
        clientSecret: 'cipher-secret',
        source: 'settings',
      },
    ]);
  });

  it('passes through plaintext Settings values (decrypt fallback, as findAll does)', () => {
    expect(
      resolveSocialProvidersFromRows([
        row('google', true, 'plain-id', 'plain-secret'),
      ]),
    ).toEqual([
      {
        id: 'google',
        clientId: 'plain-id',
        clientSecret: 'plain-secret',
        source: 'settings',
      },
    ]);
  });
});

describe('resolveSocialProviders — fingerprint + DB failure', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    for (const k of ENV_KEYS) delete process.env[k];
  });

  it('same rows give the same fingerprint; a changed row changes it', async () => {
    const rows = [row('google', true, 'g-id', 'g-secret')];
    findMany.mockResolvedValue(rows);
    const first = await resolveSocialProviders();
    const second = await resolveSocialProviders();
    expect(second.fingerprint).toBe(first.fingerprint);

    findMany.mockResolvedValue([row('google', false, 'g-id', 'g-secret')]);
    const third = await resolveSocialProviders();
    expect(third.fingerprint).not.toBe(first.fingerprint);
    expect(third.providers).toEqual([]);
  });

  it('a database failure falls back to env instead of throwing', async () => {
    process.env.AUTH_GOOGLE_ID = 'env-id';
    process.env.AUTH_GOOGLE_SECRET = 'env-secret';
    findMany.mockRejectedValue(new Error('db down'));
    const { providers } = await resolveSocialProviders();
    expect(providers).toEqual([
      {
        id: 'google',
        clientId: 'env-id',
        clientSecret: 'env-secret',
        source: 'env',
      },
    ]);
  });
});

describe('getAuth — dynamic instance caching', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    for (const k of ENV_KEYS) delete process.env[k];
  });

  it('builds once per fingerprint and rebuilds only when rows change', async () => {
    findMany.mockResolvedValue([row('google', true, 'g-id', 'g-secret')]);
    const callsBefore = betterAuthMock.mock.calls.length;

    const first = await getAuth();
    expect(betterAuthMock.mock.calls.length).toBe(callsBefore + 1);

    const second = await getAuth();
    expect(second).toBe(first);
    expect(betterAuthMock.mock.calls.length).toBe(callsBefore + 1);

    findMany.mockResolvedValue([row('google', false, 'g-id', 'g-secret')]);
    const third = await getAuth();
    expect(third).not.toBe(first);
    expect(betterAuthMock.mock.calls.length).toBe(callsBefore + 2);
  });

  it('the dynamic instance carries only the resolved providers, with the rest of the config intact', async () => {
    findMany.mockResolvedValue([row('google', true, 'g-id', 'g-secret')]);
    const instance = (await getAuth()) as unknown as { options: any };
    expect(instance.options.socialProviders).toEqual({
      google: { clientId: 'g-id', clientSecret: 'g-secret' },
    });
    expect(instance.options.emailAndPassword.enabled).toBe(true);
    expect(instance.options.basePath).toBe('/api/better-auth');
  });
});
