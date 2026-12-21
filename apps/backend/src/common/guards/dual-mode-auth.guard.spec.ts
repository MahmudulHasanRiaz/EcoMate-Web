import { Test, TestingModule } from '@nestjs/testing';
import { Reflector } from '@nestjs/core';
import { DualModeAuthGuard } from './dual-mode-auth.guard';
import { PrismaService } from '../../prisma/prisma.service';

jest.mock('../../better-auth/auth.config', () => ({
  auth: { api: { getSession: jest.fn() } },
}));

jest.mock('better-auth/node', () => ({
  fromNodeHeaders: jest.fn(() => ({})),
}));

import { auth } from '../../better-auth/auth.config';

describe('DualModeAuthGuard — Better Auth session only (legacy JWT removed)', () => {
  let guard: DualModeAuthGuard;
  let prisma: PrismaService;
  let reflector: { getAllAndOverride: jest.Mock };

  const makeContext = (authorization?: string) => {
    const request: any = { headers: { authorization } };
    return {
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as any;
  };

  const baSession = (permissions: string[] = ['view_orders']) => ({
    user: { id: 'ba-1', role: 'employee', permissions },
    session: { id: 's-1' },
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    (auth.api.getSession as jest.Mock).mockResolvedValue(null);
    reflector = { getAllAndOverride: jest.fn(() => false) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DualModeAuthGuard,
        { provide: Reflector, useValue: reflector },
        {
          provide: PrismaService,
          useValue: {
            userProfile: {
              findUnique: jest.fn(),
              findFirst: jest.fn(),
              create: jest.fn(),
            },
            userSettings: { create: jest.fn() },
            betterAuthUser: { findUnique: jest.fn() },
          },
        },
      ],
    }).compile();
    guard = module.get<DualModeAuthGuard>(DualModeAuthGuard);
    prisma = module.get<PrismaService>(PrismaService);
  });

  it('BA session path keeps session.user.permissions on request.user', async () => {
    (auth.api.getSession as jest.Mock).mockResolvedValue(baSession());
    (prisma.userProfile.findFirst as jest.Mock).mockResolvedValue({
      id: 'user-1',
      role: 'employee',
      status: 'active',
      betterAuthUserId: 'ba-1',
    });

    const context = makeContext();
    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    const req = context.switchToHttp().getRequest();
    expect(req.user.userId).toBe('user-1');
    expect(req.user.permissions).toEqual(['view_orders']);
    expect(req.user.betterAuthSession).toBeDefined();
  });

  it('a legacy Bearer token alone no longer authenticates', async () => {
    // No BA session; the Authorization header must be ignored entirely —
    // no profile lookup by token subject, straight to 401.
    const context = makeContext('Bearer <redacted>');

    await expect(guard.canActivate(context)).rejects.toThrow(
      'Authentication required',
    );
    expect(prisma.userProfile.findUnique).not.toHaveBeenCalled();
    expect(context.switchToHttp().getRequest().user).toBeUndefined();
  });

  it('public routes pass through without a session', async () => {
    reflector.getAllAndOverride.mockReturnValue(true);

    const context = makeContext();
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('BA path rejects an inactive account', async () => {
    (auth.api.getSession as jest.Mock).mockResolvedValue(baSession());
    (prisma.userProfile.findFirst as jest.Mock).mockResolvedValue({
      id: 'user-1',
      role: 'employee',
      status: 'inactive',
      betterAuthUserId: 'ba-1',
    });

    await expect(guard.canActivate(makeContext())).rejects.toThrow(
      'Account is not active',
    );
  });

  it('BA path rejects a locked account', async () => {
    (auth.api.getSession as jest.Mock).mockResolvedValue(baSession());
    (prisma.userProfile.findFirst as jest.Mock).mockResolvedValue({
      id: 'user-1',
      role: 'employee',
      status: 'active',
      lockoutUntil: new Date(Date.now() + 60_000),
      betterAuthUserId: 'ba-1',
    });

    await expect(guard.canActivate(makeContext())).rejects.toThrow(
      'Account is temporarily locked',
    );
  });

  it('BA race-retry path rejects an inactive existing profile', async () => {
    (auth.api.getSession as jest.Mock).mockResolvedValue({
      user: {
        id: 'ba-1',
        email: 'emp@example.com',
        name: 'Emp One',
        role: 'employee',
        permissions: ['view_orders'],
      },
      session: { id: 's-1' },
    });
    (prisma.userProfile.findFirst as jest.Mock)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'user-1',
        role: 'employee',
        status: 'inactive',
        betterAuthUserId: 'ba-1',
      });
    (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.userProfile.create as jest.Mock).mockRejectedValue(
      new Error('unique constraint'),
    );

    const context = makeContext();
    await expect(guard.canActivate(context)).rejects.toThrow(
      'Account is not active',
    );
  });

  it('BA race-retry path accepts an active existing profile', async () => {
    (auth.api.getSession as jest.Mock).mockResolvedValue({
      user: {
        id: 'ba-1',
        email: 'emp@example.com',
        name: 'Emp One',
        role: 'employee',
        permissions: ['view_orders'],
      },
      session: { id: 's-1' },
    });
    (prisma.userProfile.findFirst as jest.Mock)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'user-1',
        role: 'employee',
        status: 'active',
        betterAuthUserId: 'ba-1',
      });
    (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.userProfile.create as jest.Mock).mockRejectedValue(
      new Error('unique constraint'),
    );

    const context = makeContext();
    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(context.switchToHttp().getRequest().user.userId).toBe('user-1');
  });
});
