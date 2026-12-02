import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { SessionsService } from './sessions.service';
import { PrismaService } from '../prisma/prisma.service';

describe('SessionsService.close', () => {
  let service: SessionsService;
  let prisma: PrismaService;

  const openSession = {
    id: 'session-1',
    cashierId: 'cashier-1',
    status: 'open',
    openingBalance: 1000,
    orders: [{ total: 250 }, { total: 50 }],
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SessionsService,
        {
          provide: PrismaService,
          useValue: {
            posSession: {
              findFirst: jest.fn(),
              create: jest.fn(),
              update: jest.fn(),
            },
            warehouse: { findUnique: jest.fn() },
            order: { findMany: jest.fn() },
          },
        },
      ],
    }).compile();

    service = module.get<SessionsService>(SessionsService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('lets a cashier close their own till and computes the expected balance', async () => {
    (prisma.posSession.findFirst as jest.Mock).mockResolvedValue(openSession);
    (prisma.posSession.update as jest.Mock).mockResolvedValue({
      ...openSession,
      status: 'closed',
    });

    await service.close('session-1', { closingBalance: 1300 }, 'cashier-1', 'cashier');

    expect(prisma.posSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'session-1', status: 'open', cashierId: 'cashier-1' },
      }),
    );
    expect(prisma.posSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'closed',
          closingBalance: 1300,
          expectedBalance: 1300,
        }),
      }),
    );
  });

  it('does not let a cashier close another cashier till', async () => {
    (prisma.posSession.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(
      service.close('session-1', { closingBalance: 1300 }, 'cashier-2', 'cashier'),
    ).rejects.toThrow(NotFoundException);
    expect(prisma.posSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'session-1', status: 'open', cashierId: 'cashier-2' },
      }),
    );
    expect(prisma.posSession.update).not.toHaveBeenCalled();
  });

  it('lets an admin close a deactivated cashier till', async () => {
    (prisma.posSession.findFirst as jest.Mock).mockResolvedValue(openSession);
    (prisma.posSession.update as jest.Mock).mockResolvedValue({
      ...openSession,
      status: 'closed',
    });

    await service.close('session-1', { closingBalance: 1300 }, 'admin-1', 'admin');

    expect(prisma.posSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'session-1', status: 'open' },
      }),
    );
    expect(prisma.posSession.update).toHaveBeenCalled();
  });

  it('lets a superadmin close any open till', async () => {
    (prisma.posSession.findFirst as jest.Mock).mockResolvedValue(openSession);
    (prisma.posSession.update as jest.Mock).mockResolvedValue({
      ...openSession,
      status: 'closed',
    });

    await service.close('session-1', { closingBalance: 1300 }, 'sa-1', 'superadmin');

    expect(prisma.posSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'session-1', status: 'open' },
      }),
    );
    expect(prisma.posSession.update).toHaveBeenCalled();
  });
});
