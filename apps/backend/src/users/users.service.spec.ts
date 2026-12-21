import { Test, TestingModule } from '@nestjs/testing';
import {
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '@prisma/client';

jest.mock('bcryptjs', () => ({
  hash: jest.fn().mockResolvedValue('$2a$12$hashedpassword'),
  compare: jest.fn().mockResolvedValue(true),
}));

jest.mock('../better-auth/prisma', () => ({
  baPrisma: {
    betterAuthUser: {
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    betterAuthAccount: {
      create: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      delete: jest.fn(),
    },
    betterAuthSession: {
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  },
}));

import * as bcrypt from 'bcryptjs';
import { baPrisma } from '../better-auth/prisma';

describe('UsersService', () => {
  let service: UsersService;
  let prisma: PrismaService;

  const mockUser = {
    id: 'user-id-1',
    firstName: 'John',
    lastName: 'Doe',
    username: 'johndoe',
    email: 'john@example.com',
    phoneNumber: '+8801712345678',
    password: '$2a$12$hashedpassword',
    status: 'active',
    role: 'customer',
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  };

  const mockUserResponse = {
    id: 'user-id-1',
    firstName: 'John',
    lastName: 'Doe',
    username: 'johndoe',
    email: 'john@example.com',
    phoneNumber: '+8801712345678',
    status: 'active',
    role: 'customer',
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  };

  const adminActor = { userId: 'actor-1', role: 'admin' };
  const superadminActor = { userId: 'actor-sa', role: 'superadmin' };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        {
          provide: PrismaService,
          useValue: {
            $transaction: jest
              .fn()
              .mockImplementation(async (cb) => cb(prisma)),
            userProfile: {
              findMany: jest.fn(),
              findUnique: jest.fn(),
              findFirst: jest.fn(),
              create: jest.fn(),
              update: jest.fn(),
              updateMany: jest.fn(),
              delete: jest.fn(),
              deleteMany: jest.fn(),
              count: jest.fn(),
            },
            userSettings: {
              create: jest.fn(),
              upsert: jest.fn(),
              findUnique: jest.fn(),
            },
            refreshToken: {
              deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
            },
            betterAuthSession: {
              deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
            },
          },
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('findAll', () => {
    it('should return paginated users', async () => {
      (prisma.userProfile.findMany as jest.Mock).mockResolvedValue([
        mockUserResponse,
      ]);
      (prisma.userProfile.count as jest.Mock).mockResolvedValue(1);

      const result = await service.findAll({ page: 1, perPage: 10 });

      expect(prisma.userProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 0, take: 10 }),
      );
      expect(prisma.userProfile.count).toHaveBeenCalled();
      expect(result.data).toHaveLength(1);
      expect(result.meta).toEqual({
        total: 1,
        page: 1,
        perPage: 10,
        totalPages: 1,
      });
    });

    it('should filter by search term across name, username, and email', async () => {
      (prisma.userProfile.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.userProfile.count as jest.Mock).mockResolvedValue(0);

      await service.findAll({ search: 'john', page: 1, perPage: 10 });

      expect(prisma.userProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [
              { firstName: { contains: 'john', mode: 'insensitive' } },
              { lastName: { contains: 'john', mode: 'insensitive' } },
              { username: { contains: 'john', mode: 'insensitive' } },
              { email: { contains: 'john', mode: 'insensitive' } },
            ],
          },
        }),
      );
    });

    it('should filter by status and role', async () => {
      (prisma.userProfile.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.userProfile.count as jest.Mock).mockResolvedValue(0);

      await service.findAll({ status: 'active', role: 'customer' });

      expect(prisma.userProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { status: 'active', role: 'customer' },
        }),
      );
    });

    it('should use default sort by createdAt desc', async () => {
      (prisma.userProfile.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.userProfile.count as jest.Mock).mockResolvedValue(0);

      await service.findAll({});

      expect(prisma.userProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: { createdAt: 'desc' } }),
      );
    });

    it('should handle custom sorting', async () => {
      (prisma.userProfile.findMany as jest.Mock).mockResolvedValue([
        mockUserResponse,
      ]);
      (prisma.userProfile.count as jest.Mock).mockResolvedValue(1);

      await service.findAll({ sort: 'email', order: 'asc' });

      expect(prisma.userProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: { email: 'asc' } }),
      );
    });

    it('should handle second page correctly', async () => {
      (prisma.userProfile.findMany as jest.Mock).mockResolvedValue([
        mockUserResponse,
      ]);
      (prisma.userProfile.count as jest.Mock).mockResolvedValue(11);

      await service.findAll({ page: 2, perPage: 10 });

      expect(prisma.userProfile.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 10, take: 10 }),
      );
    });
  });

  describe('findOne', () => {
    it('should return a user by id', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(
        mockUserResponse,
      );

      const result = await service.findOne('user-id-1');

      expect(prisma.userProfile.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'user-id-1' } }),
      );
      expect(result).not.toHaveProperty('password');
      expect(result.id).toBe('user-id-1');
    });

    it('should throw NotFoundException if user not found', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(service.findOne('nonexistent-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('create', () => {
    const createDto = {
      firstName: 'Jane',
      lastName: 'Smith',
      username: 'janesmith',
      email: 'jane@example.com',
      phoneNumber: '01798765432',
      password: 'securepassword',
      role: UserRole.admin,
    };

    it('should create a user successfully', async () => {
      (prisma.userProfile.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.userProfile.create as jest.Mock).mockResolvedValue({
        id: 'user-id-2',
        firstName: 'Jane',
        lastName: 'Smith',
        username: 'janesmith',
        email: 'jane@example.com',
        phoneNumber: '+8801798765432',
        status: 'active',
        role: UserRole.admin,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      (prisma.userSettings.create as jest.Mock).mockResolvedValue({
        id: 'settings-2',
        userId: 'user-id-2',
      });

      const result = await service.create(createDto);

      expect(prisma.userProfile.findFirst).toHaveBeenCalledWith({
        where: {
          OR: [{ email: createDto.email }, { username: createDto.username }],
        },
      });
      expect(bcrypt.hash).toHaveBeenCalledWith(createDto.password, 12);
      expect(prisma.userProfile.create).toHaveBeenCalled();
      expect(prisma.userSettings.create).toHaveBeenCalledWith({
        data: { userId: 'user-id-2' },
      });
      expect(result).not.toHaveProperty('password');
    });

    it('should throw ConflictException if email or username exists', async () => {
      (prisma.userProfile.findFirst as jest.Mock).mockResolvedValue(mockUser);

      await expect(service.create(createDto)).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.userProfile.create).not.toHaveBeenCalled();
    });

    it('ignores override_permissions on create (custom access is HR-only now, via Employee Management)', async () => {
      (prisma.userProfile.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.userProfile.create as jest.Mock).mockResolvedValue({
        ...mockUserResponse,
        id: 'user-id-3',
      });
      (prisma.userSettings.create as jest.Mock).mockResolvedValue({
        id: 'settings-3',
        userId: 'user-id-3',
      });
      (baPrisma.betterAuthUser.create as jest.Mock).mockResolvedValue({
        id: 'ba-3',
      });
      (prisma.userProfile.update as jest.Mock).mockResolvedValue(
        mockUserResponse,
      );

      await service.create({
        ...createDto,
        username: 'janesmith3',
        email: 'jane3@example.com',
        override_permissions: ['view_orders'],
      } as any);

      const createData = (baPrisma.betterAuthUser.create as jest.Mock).mock
        .calls[0][0].data;
      expect(createData).not.toHaveProperty('override_permissions');
    });

    it('should omit override_permissions from BA create when not provided', async () => {
      (prisma.userProfile.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.userProfile.create as jest.Mock).mockResolvedValue({
        ...mockUserResponse,
        id: 'user-id-4',
      });
      (prisma.userSettings.create as jest.Mock).mockResolvedValue({
        id: 'settings-4',
        userId: 'user-id-4',
      });
      (baPrisma.betterAuthUser.create as jest.Mock).mockResolvedValue({
        id: 'ba-4',
      });

      await service.create({
        ...createDto,
        username: 'janesmith4',
        email: 'jane4@example.com',
      });

      const createData = (baPrisma.betterAuthUser.create as jest.Mock).mock
        .calls[0][0].data;
      expect(createData).not.toHaveProperty('override_permissions');
    });
  });

  describe('update', () => {
    const updateDto = {
      firstName: 'Johnny',
      email: 'johnny@example.com',
    };

    it('should update a user successfully', async () => {
      (prisma.userProfile.findUnique as jest.Mock)
        .mockResolvedValueOnce(mockUserResponse)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      (prisma.userProfile.update as jest.Mock).mockResolvedValue({
        ...mockUserResponse,
        firstName: 'Johnny',
        email: 'johnny@example.com',
      });

      const result = await service.update(adminActor, 'user-id-1', updateDto);

      expect(prisma.userProfile.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'user-id-1' } }),
      );
      expect(result.firstName).toBe('Johnny');
      expect(result.email).toBe('johnny@example.com');
    });

    it('should throw NotFoundException if user not found', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(service.update(adminActor, 'nonexistent-id', updateDto)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ConflictException if new email is already taken', async () => {
      (prisma.userProfile.findUnique as jest.Mock)
        .mockResolvedValueOnce(mockUserResponse)
        .mockResolvedValueOnce({
          id: 'other-user',
          email: 'johnny@example.com',
        });

      await expect(
        service.update(adminActor, 'user-id-1', { email: 'johnny@example.com' }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException if new username is already taken', async () => {
      (prisma.userProfile.findUnique as jest.Mock)
        .mockResolvedValueOnce(mockUserResponse)
        .mockResolvedValueOnce({ id: 'other-user', username: 'takenuser' });

      await expect(
        service.update(adminActor, 'user-id-1', { username: 'takenuser' }),
      ).rejects.toThrow(ConflictException);
    });

    it('should hash password when updating password', async () => {
      (prisma.userProfile.findUnique as jest.Mock)
        .mockResolvedValueOnce(mockUserResponse)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      (bcrypt.hash as jest.Mock).mockResolvedValueOnce('$2a$12$newhashed');
      (prisma.userProfile.update as jest.Mock).mockResolvedValue(
        mockUserResponse,
      );

      await service.update(adminActor, 'user-id-1', { password: 'newpassword123' });

      expect(bcrypt.hash).toHaveBeenCalledWith('newpassword123', 12);
    });

    it('admin reset creates BA credential row when none exists and clears lockout', async () => {
      (prisma.userProfile.findUnique as jest.Mock)
        .mockResolvedValueOnce({ ...mockUserResponse, betterAuthUserId: 'ba-1' })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      (prisma.userProfile.update as jest.Mock).mockResolvedValue(mockUserResponse);
      (baPrisma.betterAuthUser.findUnique as jest.Mock).mockResolvedValue({ id: 'ba-1' });
      (baPrisma.betterAuthAccount.updateMany as jest.Mock).mockResolvedValue({ count: 0 });
      (baPrisma.betterAuthAccount.create as jest.Mock).mockResolvedValue({});

      await service.update(adminActor, 'user-id-1', { password: 'P@ss w0rd!#%&*' });

      expect(baPrisma.betterAuthAccount.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ userId: 'ba-1', providerId: 'credential' }),
        }),
      );
      expect(prisma.userProfile.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { failedLoginAttempts: 0, lockoutUntil: null },
        }),
      );
    });

    it('should omit status, role, password from the data if not provided', async () => {
      (prisma.userProfile.findUnique as jest.Mock)
        .mockResolvedValueOnce(mockUserResponse)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      (prisma.userProfile.update as jest.Mock).mockResolvedValue(
        mockUserResponse,
      );

      await service.update(adminActor, 'user-id-1', { firstName: 'Johnny' });

      const updateCall = (prisma.userProfile.update as jest.Mock).mock
        .calls[0][0];
      expect(updateCall.data).not.toHaveProperty('password');
      expect(updateCall.data).not.toHaveProperty('status');
      expect(updateCall.data).not.toHaveProperty('role');
    });

    it('ignores override_permissions on update (custom access is HR-only now, via Employee Management)', async () => {
      (prisma.userProfile.findUnique as jest.Mock)
        .mockResolvedValueOnce({
          ...mockUserResponse,
          betterAuthUserId: 'ba-1',
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      (prisma.userProfile.update as jest.Mock).mockResolvedValue(
        mockUserResponse,
      );

      await service.update(adminActor, 'user-id-1', {
        override_permissions: ['view_orders', 'view_products'],
      } as any);

      // The DTO carries only override_permissions, which user update now
      // ignores entirely — so no BA write happens at all.
      expect(baPrisma.betterAuthUser.update).not.toHaveBeenCalled();
    });

    it('update with undefined override_permissions leaves BA user unchanged (no BA write)', async () => {
      (prisma.userProfile.findUnique as jest.Mock)
        .mockResolvedValueOnce({
          ...mockUserResponse,
          betterAuthUserId: 'ba-1',
        });
      (prisma.userProfile.update as jest.Mock).mockResolvedValue(
        mockUserResponse,
      );

      await service.update(adminActor, 'user-id-1', { status: 'inactive' });

      expect(baPrisma.betterAuthUser.update).not.toHaveBeenCalled();
    });
  });

  describe('deactivate', () => {
    it('sets status inactive and revokes refresh + BA sessions', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        betterAuthUserId: 'ba-1',
      });
      (prisma.userProfile.update as jest.Mock).mockResolvedValue({
        ...mockUserResponse,
        status: 'inactive',
      });

      const result = await service.deactivate(adminActor, 'user-id-1');

      expect(prisma.userProfile.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-id-1' },
          data: { status: 'inactive' },
        }),
      );
      expect((prisma as any).refreshToken.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-id-1' },
      });
      expect((prisma as any).betterAuthSession.deleteMany).toHaveBeenCalledWith(
        { where: { userId: 'ba-1' } },
      );
      expect(result.status).toBe('inactive');
    });

    it('throws NotFoundException if user not found', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(
        service.deactivate(adminActor, 'nonexistent-id'),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.userProfile.update).not.toHaveBeenCalled();
    });

    it('forbids deactivating your own account', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(mockUser);

      await expect(
        service.deactivate({ userId: 'user-id-1', role: 'admin' }, 'user-id-1'),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.userProfile.update).not.toHaveBeenCalled();
    });

    it('forbids a non-superadmin deactivating a superadmin', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        role: 'superadmin',
      });

      await expect(
        service.deactivate(adminActor, 'user-id-1'),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.userProfile.update).not.toHaveBeenCalled();
    });

    it('forbids deactivating the last active superadmin', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        id: 'sa-1',
        role: 'superadmin',
        status: 'active',
      });
      (prisma.userProfile.count as jest.Mock).mockResolvedValue(1);

      await expect(
        service.deactivate(superadminActor, 'sa-1'),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.userProfile.count).toHaveBeenCalledWith({
        where: { role: 'superadmin', status: 'active' },
      });
      expect(prisma.userProfile.update).not.toHaveBeenCalled();
    });

    it('allows a superadmin to deactivate another superadmin when more than one is active', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        id: 'sa-1',
        role: 'superadmin',
        status: 'active',
      });
      (prisma.userProfile.count as jest.Mock).mockResolvedValue(2);
      (prisma.userProfile.update as jest.Mock).mockResolvedValue({
        ...mockUserResponse,
        id: 'sa-1',
        role: 'superadmin',
        status: 'inactive',
      });

      const result = await service.deactivate(superadminActor, 'sa-1');

      expect(result.status).toBe('inactive');
    });
  });

  describe('reactivate', () => {
    it('sets status active and clears lockout without touching sessions', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        status: 'inactive',
        lockoutUntil: new Date(Date.now() + 60_000),
        failedLoginAttempts: 5,
      });
      (prisma.userProfile.update as jest.Mock).mockResolvedValue({
        ...mockUserResponse,
        status: 'active',
      });

      const result = await service.reactivate(adminActor, 'user-id-1');

      expect(prisma.userProfile.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-id-1' },
          data: {
            status: 'active',
            lockoutUntil: null,
            failedLoginAttempts: 0,
          },
        }),
      );
      expect((prisma as any).refreshToken.deleteMany).not.toHaveBeenCalled();
      expect(result.status).toBe('active');
    });

    it('forbids a non-superadmin reactivating a superadmin', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        role: 'superadmin',
        status: 'inactive',
      });

      await expect(
        service.reactivate(adminActor, 'user-id-1'),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.userProfile.update).not.toHaveBeenCalled();
    });

    it('throws NotFoundException if user not found', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(
        service.reactivate(adminActor, 'nonexistent-id'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('update status/password session safety', () => {
    it('revokes sessions when update flips status to inactive', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        betterAuthUserId: 'ba-1',
      });
      (prisma.userProfile.update as jest.Mock).mockResolvedValue({
        ...mockUserResponse,
        status: 'inactive',
      });

      await service.update(adminActor, 'user-id-1', { status: 'inactive' });

      expect((prisma as any).refreshToken.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-id-1' },
      });
      expect((prisma as any).betterAuthSession.deleteMany).toHaveBeenCalledWith(
        { where: { userId: 'ba-1' } },
      );
    });

    it('forbids self-deactivation through update', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(mockUser);

      await expect(
        service.update({ userId: 'user-id-1', role: 'admin' }, 'user-id-1', {
          status: 'inactive',
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.userProfile.update).not.toHaveBeenCalled();
    });

    it('forbids reactivating a superadmin through update as a non-superadmin', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        role: 'superadmin',
        status: 'inactive',
      });

      await expect(
        service.update(adminActor, 'user-id-1', { status: 'active' }),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.userProfile.update).not.toHaveBeenCalled();
    });

    it('clears lockout when update reactivates', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        status: 'suspended',
        lockoutUntil: new Date(Date.now() + 60_000),
        failedLoginAttempts: 3,
      });
      (prisma.userProfile.update as jest.Mock).mockResolvedValue(
        mockUserResponse,
      );

      await service.update(adminActor, 'user-id-1', { status: 'active' });

      const updateCall = (prisma.userProfile.update as jest.Mock).mock
        .calls[0][0];
      expect(updateCall.data).toEqual(
        expect.objectContaining({
          status: 'active',
          lockoutUntil: null,
          failedLoginAttempts: 0,
        }),
      );
    });

    it('revokes sessions after a password change syncs to BA', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        betterAuthUserId: 'ba-1',
      });
      (prisma.userProfile.update as jest.Mock).mockResolvedValue(
        mockUserResponse,
      );

      await service.update(adminActor, 'user-id-1', {
        password: 'newpassword123',
      });

      expect(baPrisma.betterAuthAccount.updateMany).toHaveBeenCalled();
      expect((prisma as any).refreshToken.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-id-1' },
      });
      expect((prisma as any).betterAuthSession.deleteMany).toHaveBeenCalledWith(
        { where: { userId: 'ba-1' } },
      );
    });
  });

  describe('bulkUpdateStatus', () => {
    it('updates safe ids, skips unsafe/missing with reasons, and revokes sessions', async () => {
      const targets: Record<string, any> = {
        'user-id-1': { ...mockUser, betterAuthUserId: 'ba-1' },
        'self-id': { ...mockUser, id: 'self-id', role: 'admin' },
        'sa-id': { ...mockUser, id: 'sa-id', role: 'superadmin' },
      };
      (prisma.userProfile.findUnique as jest.Mock).mockImplementation(
        async ({ where }: any) => targets[where.id] ?? null,
      );
      (prisma.userProfile.update as jest.Mock).mockResolvedValue(
        mockUserResponse,
      );

      const result = await service.bulkUpdateStatus(
        { userId: 'self-id', role: 'admin' },
        ['user-id-1', 'missing-id', 'self-id', 'sa-id'],
        'inactive',
      );

      expect(result.updated).toBe(1);
      expect(result.skipped).toEqual([
        { id: 'missing-id', reason: 'User not found' },
        { id: 'self-id', reason: 'You cannot deactivate your own account' },
        {
          id: 'sa-id',
          reason: 'Only a superadmin can deactivate a superadmin account',
        },
      ]);
      expect(result.message).toBe('1 users updated successfully, 3 skipped');
      expect((prisma as any).refreshToken.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-id-1' },
      });
    });

    it('rejects an invalid status', async () => {
      await expect(
        service.bulkUpdateStatus(adminActor, ['user-id-1'], 'bogus'),
      ).rejects.toThrow(BadRequestException);
    });

    it('bulk reactivation clears lockout and does not revoke sessions', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        status: 'inactive',
      });
      (prisma.userProfile.update as jest.Mock).mockResolvedValue(
        mockUserResponse,
      );

      const result = await service.bulkUpdateStatus(
        adminActor,
        ['user-id-1'],
        'active',
      );

      expect(result).toEqual({
        message: '1 users updated successfully',
        updated: 1,
        skipped: [],
      });
      const updateCall = (prisma.userProfile.update as jest.Mock).mock
        .calls[0][0];
      expect(updateCall.data).toEqual({
        status: 'active',
        lockoutUntil: null,
        failedLoginAttempts: 0,
      });
      expect((prisma as any).refreshToken.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('hard delete removal', () => {
    it('exposes no remove/bulkDelete service methods', () => {
      expect((service as any).remove).toBeUndefined();
      expect((service as any).bulkDelete).toBeUndefined();
    });
  });
});
