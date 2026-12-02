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
      select: { status: true },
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
});
