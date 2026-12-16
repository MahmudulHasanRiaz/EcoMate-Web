jest.mock('better-auth', () => ({
  betterAuth: jest.fn((options: any) => ({ options, api: {} })),
}));

jest.mock('better-auth/adapters/prisma', () => ({
  prismaAdapter: jest.fn(() => ({})),
}));

jest.mock('better-auth/plugins', () => ({
  customSession: jest.fn(() => ({ id: 'custom-session' })),
  twoFactor: jest.fn(() => ({ id: 'two-factor' })),
  emailOTP: jest.fn(() => ({ id: 'email-otp' })),
  phoneNumber: jest.fn(() => ({ id: 'phone-number' })),
}));

jest.mock('better-auth/api', () => ({
  APIError: {
    from: (status: string, body: any) =>
      Object.assign(new Error(body.message), { status, ...body }),
  },
}));

jest.mock('./prisma', () => ({
  baPrisma: {
    userProfile: { findFirst: jest.fn() },
    betterAuthUser: { findUnique: jest.fn(), findFirst: jest.fn() },
    betterAuthAccount: { findFirst: jest.fn() },
  },
}));

import { betterAuth } from 'better-auth';
import { baPrisma } from './prisma';
import './auth.config';

describe('better-auth config — session-create status gate', () => {
  const options = (betterAuth as jest.Mock).mock.calls[0][0];
  const before = options.databaseHooks.session.create.before;

  const findFirst = baPrisma.userProfile.findFirst as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('registers a session.create.before hook', () => {
    expect(typeof before).toBe('function');
  });

  it('rejects session creation for a deactivated linked profile', async () => {
    findFirst.mockResolvedValue({ status: 'inactive' });

    const result = await before({ userId: 'ba-1' }, null);

    expect(result).toBe(false);
    expect(findFirst).toHaveBeenCalledWith({
      where: { betterAuthUserId: 'ba-1' },
      select: { status: true, lockoutUntil: true },
    });
  });

  it('rejects session creation for suspended and invited profiles', async () => {
    findFirst.mockResolvedValue({ status: 'suspended' });
    await expect(before({ userId: 'ba-1' }, null)).resolves.toBe(false);

    findFirst.mockResolvedValue({ status: 'invited' });
    await expect(before({ userId: 'ba-1' }, null)).resolves.toBe(false);
  });

  it('allows session creation for an active linked profile', async () => {
    findFirst.mockResolvedValue({ status: 'active' });

    await expect(before({ userId: 'ba-1' }, null)).resolves.not.toBe(false);
  });

  it('allows session creation when no profile is linked yet (BA-only/social sign-up)', async () => {
    findFirst.mockResolvedValue(null);

    await expect(before({ userId: 'ba-new' }, null)).resolves.not.toBe(false);
  });

  it('rejects session creation while the account is locked out (D5)', async () => {
    findFirst.mockResolvedValue({
      status: 'active',
      lockoutUntil: new Date(Date.now() + 10 * 60 * 1000),
    });

    await expect(before({ userId: 'ba-1' }, null)).resolves.toBe(false);
  });

  it('allows session creation after the lockout expires', async () => {
    findFirst.mockResolvedValue({
      status: 'active',
      lockoutUntil: new Date(Date.now() - 1000),
    });

    await expect(before({ userId: 'ba-1' }, null)).resolves.not.toBe(false);
  });
});

describe('better-auth config — Phase 3 expand defaults', () => {
  const options = (betterAuth as jest.Mock).mock.calls[0][0];

  it('registers dual-verify password hooks (D1)', () => {
    expect(typeof options.emailAndPassword.password.hash).toBe('function');
    expect(typeof options.emailAndPassword.password.verify).toBe('function');
  });

  it('static instance has no OTP/2FA plugins (password + social default)', () => {
    const ids = options.plugins.map((p: any) => p.id);
    expect(ids).toEqual(['custom-session']);
  });
});


describe('better-auth config — email-OTP account-delete guard (MT H4)', () => {
  const options = (betterAuth as jest.Mock).mock.calls[0][0];
  const before = options.databaseHooks.account.delete.before;
  const findUser = (baPrisma as any).betterAuthUser.findUnique as jest.Mock;
  const findAccount = (baPrisma as any).betterAuthAccount
    .findFirst as jest.Mock;

  beforeEach(() => jest.clearAllMocks());

  it('blocks credential deletion for unverified OTP sign-in', async () => {
    findUser.mockResolvedValue({ id: 'ba-1', emailVerified: false });
    findAccount.mockResolvedValue({ id: 'acc-1' });
    await expect(
      before({ userId: 'ba-1' }, { path: '/sign-in/email-otp' }),
    ).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });
  });

  it('allows verified users and other paths', async () => {
    findUser.mockResolvedValue({ id: 'ba-1', emailVerified: true });
    await expect(
      before({ userId: 'ba-1' }, { path: '/sign-in/email-otp' }),
    ).resolves.toBeUndefined();
    await expect(
      before({ userId: 'ba-1' }, { path: '/unlink-account' }),
    ).resolves.toBeUndefined();
  });
});
