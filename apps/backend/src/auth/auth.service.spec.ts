import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import {
  ConflictException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';

jest.mock('better-auth/crypto', () => ({
  hashPassword: jest.fn().mockResolvedValue('$2a$12$hashedpassword'),
}));

jest.mock('bcryptjs', () => ({
  hash: jest.fn().mockResolvedValue('$2a$12$hashedpassword'),
  compare: jest.fn().mockResolvedValue(true),
}));

import * as bcrypt from 'bcryptjs';
import { baPrisma } from '../better-auth/prisma';

describe('AuthService', () => {
  let service: AuthService;
  let prisma: PrismaService;
  let jwtService: JwtService;

  const mockUser = {
    id: 'user-id-1',
    email: 'test@example.com',
    role: 'customer',
    firstName: 'John',
    lastName: 'Doe',
    username: 'johndoe',
    phoneNumber: '+8801712345678',
    password: '$2a$12$hashedpassword',
    status: 'active',
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: PrismaService,
          useValue: {
            isRestoreWriteBlocked: jest.fn().mockResolvedValue(false),
            userProfile: {
              findFirst: jest.fn(),
              findUnique: jest.fn(),
              create: jest.fn(),
              update: jest.fn(),
              updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            },
            employee: {
              findFirst: jest.fn(),
            },
            betterAuthUser: {
              findUnique: jest.fn(),
            },
            userSettings: {
              create: jest.fn(),
            },
            refreshToken: {
              findUnique: jest.fn(),
              create: jest.fn(),
              delete: jest.fn(),
              deleteMany: jest.fn(),
            },
            customerProfile: {
              upsert: jest.fn(),
              findUnique: jest.fn(),
            },
            verificationToken: {
              create: jest.fn(),
              findFirst: jest.fn(),
              findUnique: jest.fn(),
              update: jest.fn(),
            },
          },
        },
        {
          provide: JwtService,
          useValue: {
            sign: jest.fn(),
          },
        },
        {
          provide: EmailService,
          useValue: {
            sendOtp: jest.fn().mockResolvedValue(undefined),
            sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    prisma = module.get<PrismaService>(PrismaService);
    jwtService = module.get<JwtService>(JwtService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('register', () => {
    const registerDto = {
      firstName: 'John',
      lastName: 'Doe',
      username: 'johndoe',
      email: 'test@example.com',
      password: 'password123',
      phoneNumber: '01712345678',
    };

    it('should register a new user successfully', async () => {
      (prisma.userProfile.findFirst as jest.Mock).mockResolvedValue(null);
      const baUserCreate = baPrisma.betterAuthUser.create as jest.Mock;
      baUserCreate.mockResolvedValue({ id: 'ba-user-id' });
      (prisma.userProfile.create as jest.Mock).mockResolvedValue(mockUser);
      (prisma.userSettings.create as jest.Mock).mockResolvedValue({
        id: 'settings-id',
        userId: mockUser.id,
      });
      (prisma.customerProfile.upsert as jest.Mock).mockResolvedValue({});
      (prisma.verificationToken.create as jest.Mock).mockResolvedValue({
        id: 'verification-id',
      });

      const result = await service.register(registerDto);

      expect(prisma.userProfile.findFirst).toHaveBeenCalledWith({
        where: {
          OR: [
            { email: registerDto.email },
            { username: registerDto.username },
          ],
        },
      });
      expect(bcrypt.hash).toHaveBeenCalledWith(registerDto.password, 12);
      expect(baUserCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ email: registerDto.email, role: 'customer' }),
        }),
      );
      expect(baPrisma.betterAuthAccount.create).toHaveBeenCalled();
      expect(prisma.userProfile.create).toHaveBeenCalledWith({
        data: {
          firstName: registerDto.firstName,
          lastName: registerDto.lastName,
          username: registerDto.username,
          email: registerDto.email,
          phoneNumber: '+8801712345678',
          password: '$2a$12$hashedpassword',
          role: 'customer',
          betterAuthUserId: 'ba-user-id',
        },
      });
      expect(prisma.userSettings.create).toHaveBeenCalledWith({
        data: { userId: mockUser.id },
      });
      expect(prisma.customerProfile.upsert).toHaveBeenCalled();
      // Better Auth only: no legacy tokens minted or returned.
      expect(jwtService.sign).not.toHaveBeenCalled();
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
      expect(result).toEqual({
        user: {
          id: mockUser.id,
          email: mockUser.email,
          role: mockUser.role,
          isEmployee: false,
        },
      });
    });

    it('should throw ConflictException if user with email or username exists', async () => {
      (prisma.userProfile.findFirst as jest.Mock).mockResolvedValue(mockUser);

      await expect(service.register(registerDto)).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.userProfile.create).not.toHaveBeenCalled();
    });
  });

  describe('login', () => {
    const loginDto = { email: 'test@example.com', password: 'password123' };

    it('should login successfully with valid credentials', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(mockUser);
      (bcrypt.compare as jest.Mock).mockResolvedValueOnce(true);

      const result = await service.login(loginDto);

      expect(prisma.userProfile.findUnique).toHaveBeenCalledWith({
        where: { email: loginDto.email },
      });
      expect(bcrypt.compare).toHaveBeenCalledWith(
        loginDto.password,
        mockUser.password,
      );
      // Better Auth only: no legacy tokens minted or returned.
      expect(result).not.toHaveProperty('accessToken');
      expect(result).not.toHaveProperty('refreshToken');
      expect(jwtService.sign).not.toHaveBeenCalled();
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
      expect(result.user).toEqual({
        id: mockUser.id,
        email: mockUser.email,
        role: mockUser.role,
        isEmployee: false,
      });
    });

    it('login user payload reports isEmployee true for a manager with an Employee record', async () => {
      const manager = { ...mockUser, role: 'employee', betterAuthUserId: 'ba-mgr' };
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(manager);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-mgr' });

      const result = await service.login(loginDto);

      expect(prisma.employee.findFirst).toHaveBeenCalledWith({
        where: { betterAuthUserId: 'ba-mgr' },
        select: { id: true },
      });
      expect(result.user).toEqual({
        id: mockUser.id,
        email: mockUser.email,
        role: 'employee',
        isEmployee: true,
      });
    });

    it('login user payload reports isEmployee false for staff with no Employee record', async () => {
      const pureStaff = { ...mockUser, role: 'cashier' };
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(pureStaff);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);

      const result = await service.login(loginDto);

      expect(result.user).toEqual({
        id: mockUser.id,
        email: mockUser.email,
        role: 'cashier',
        isEmployee: false,
      });
    });

    it('should throw UnauthorizedException if user not found', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(service.login(loginDto)).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(service.login(loginDto)).rejects.toThrow(
        'Invalid email or password',
      );
    });

    it('should throw UnauthorizedException if account is not active', async () => {
      const inactiveUser = { ...mockUser, status: 'inactive' };
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(
        inactiveUser,
      );

      await expect(service.login(loginDto)).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(service.login(loginDto)).rejects.toThrow(
        'Account is not active',
      );
    });

    it('should throw UnauthorizedException if password is incorrect', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(mockUser);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(service.login(loginDto)).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(service.login(loginDto)).rejects.toThrow(
        'Invalid email or password',
      );
    });
  });

  describe('adminLogin', () => {
    const loginDto = { email: 'test@example.com', password: 'password123' };

    it('mints no legacy tokens: repeated logins sign nothing and store no refresh token', async () => {
      // Better Auth only — the old per-session-jti refresh JWT is gone,
      // so the duplicate-refresh-token 409 class cannot recur.
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        role: 'admin',
        betterAuthUserId: null,
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const first = await service.login(loginDto);
      const second = await service.login(loginDto);

      expect(first).not.toHaveProperty('accessToken');
      expect(second).not.toHaveProperty('refreshToken');
      expect(jwtService.sign).not.toHaveBeenCalled();
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    function mockSuccessfulLogin(user: any) {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(user);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    }

    it('rejects a customer account with the exact message', async () => {
      mockSuccessfulLogin(mockUser); // mockUser.role === 'customer'

      await expect(service.adminLogin(loginDto)).rejects.toThrow(
        'You are signed in with a customer account. Customer accounts cannot access the admin application.',
      );
      // No legacy session is minted for the rejected customer.
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('accepts a staff account and returns computed permissions', async () => {
      const cashier = { ...mockUser, role: 'cashier', betterAuthUserId: 'ba-1' };
      mockSuccessfulLogin(cashier);
      (prisma.betterAuthUser.findUnique as jest.Mock).mockResolvedValue({
        override_permissions: [],
        denied_permissions: [],
        employee: {
          accessPresetId: 'preset-1',
          accessPreset: { permissions: ['view_orders', 'create_orders'] },
        },
      });

      const result = await service.adminLogin(loginDto);

      expect(result.user.role).toBe('cashier');
      expect(result.user.permissions).toEqual([
        'view_orders',
        'create_orders',
      ]);
    });

    it('returns all permissions for an admin account', async () => {
      const admin = { ...mockUser, role: 'admin', betterAuthUserId: null };
      mockSuccessfulLogin(admin);

      const result = await service.adminLogin(loginDto);

      expect(result.user.role).toBe('admin');
      expect(result.user.permissions).toEqual(
        expect.arrayContaining(['view_orders', 'manage_payroll']),
      );
    });
  });

  describe('logout', () => {
    it('should logout and clear all refresh tokens for device', async () => {
      (prisma.refreshToken.deleteMany as jest.Mock).mockResolvedValue({
        count: 2,
      });

      const result = await service.logout('user-id-1', 'some-token');

      expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
        where: { token: 'some-token', userId: 'user-id-1' },
      });
      expect(result).toEqual({ message: 'Logged out successfully' });
    });

    it('should logout from all devices', async () => {
      (prisma.refreshToken.deleteMany as jest.Mock).mockResolvedValue({
        count: 3,
      });

      const result = await service.logout(
        'user-id-1',
        undefined,
        true,
      );

      expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-id-1' },
      });
      expect(result).toEqual({ message: 'Logged out successfully' });
    });
  });

  describe('me', () => {
    it('should return current user profile', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        id: mockUser.id,
        firstName: mockUser.firstName,
        lastName: mockUser.lastName,
        username: mockUser.username,
        email: mockUser.email,
        phoneNumber: mockUser.phoneNumber,
        status: mockUser.status,
        role: mockUser.role,
        createdAt: mockUser.createdAt,
        updatedAt: mockUser.updatedAt,
      });

      const result = await service.me('user-id-1');

      expect(prisma.userProfile.findUnique).toHaveBeenCalledWith({
        where: { id: 'user-id-1' },
        select: expect.objectContaining({ id: true, email: true }),
      });
      expect(result).not.toHaveProperty('password');
      expect(result.id).toBe('user-id-1');
      expect(result.email).toBe('test@example.com');
    });

    it('should throw UnauthorizedException if user not found', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(service.me('nonexistent-id')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('sets isEmployee true when an Employee record exists for betterAuthUserId (manager with Employee → true)', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        role: 'employee',
        betterAuthUserId: 'ba-1',
      });
      (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });

      const result = await service.me('user-id-1');

      expect(prisma.employee.findFirst).toHaveBeenCalledWith({
        where: { betterAuthUserId: 'ba-1' },
        select: { id: true, profilePictureUrl: true },
      });
      expect(result.isEmployee).toBe(true);
    });

    it('sets isEmployee false when no Employee record is linked', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        betterAuthUserId: 'ba-1',
      });
      (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);

      const result = await service.me('user-id-1');

      expect(result.isEmployee).toBe(false);
    });

    it('skips the employee lookup when the profile has no betterAuthUserId (isEmployee false)', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue({
        ...mockUser,
        betterAuthUserId: null,
      });

      const result = await service.me('user-id-1');

      expect(result.isEmployee).toBe(false);
      expect(prisma.employee.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('changePassword', () => {
    const changePasswordDto = {
      currentPassword: 'oldPassword123',
      newPassword: 'newPassword456',
    };

    it('should change password successfully', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(mockUser);
      (bcrypt.compare as jest.Mock).mockResolvedValueOnce(true);
      (bcrypt.hash as jest.Mock).mockResolvedValueOnce(
        '$2a$12$newhashedpassword',
      );
      (prisma.userProfile.update as jest.Mock).mockResolvedValue({
        ...mockUser,
        password: '$2a$12$newhashedpassword',
      });
      (prisma.refreshToken.deleteMany as jest.Mock).mockResolvedValue({
        count: 1,
      });

      const result = await service.changePassword(
        'user-id-1',
        changePasswordDto,
      );

      expect(prisma.userProfile.findUnique).toHaveBeenCalledWith({
        where: { id: 'user-id-1' },
      });
      expect(bcrypt.compare).toHaveBeenCalledWith(
        changePasswordDto.currentPassword,
        mockUser.password,
      );
      expect(bcrypt.hash).toHaveBeenCalledWith(
        changePasswordDto.newPassword,
        12,
      );
      expect(prisma.userProfile.update).toHaveBeenCalledWith({
        where: { id: 'user-id-1' },
        data: { password: '$2a$12$newhashedpassword' },
      });
      expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'user-id-1' },
      });
      expect(result).toEqual({ message: 'Password changed successfully' });
    });

    it('should throw BadRequestException if new password equals current password', async () => {
      const samePasswordDto = {
        currentPassword: 'samepass',
        newPassword: 'samepass',
      };

      await expect(
        service.changePassword('user-id-1', samePasswordDto),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.changePassword('user-id-1', samePasswordDto),
      ).rejects.toThrow('New password must be different from current password');
    });

    it('should throw UnauthorizedException if user not found', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(
        service.changePassword('nonexistent-id', changePasswordDto),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should throw BadRequestException if current password is incorrect', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(mockUser);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(
        service.changePassword('user-id-1', changePasswordDto),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.changePassword('user-id-1', changePasswordDto),
      ).rejects.toThrow('Current password is incorrect');
    });
  });

  describe('forgotPassword', () => {
    it('should return a generic message even if user not found', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(null);

      const result = await service.forgotPassword('nonexistent@example.com');

      expect(result).toEqual({
        message: 'If the email exists, a reset code has been sent',
      });
    });

    it('should return a generic message if user exists', async () => {
      (prisma.userProfile.findUnique as jest.Mock).mockResolvedValue(mockUser);

      const result = await service.forgotPassword('test@example.com');

      expect(result).toEqual({
        message: 'If the email exists, a reset code has been sent',
      });
    });
  });
});
