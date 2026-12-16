import { Test, TestingModule } from '@nestjs/testing';
import { LicenseGuard } from '../license.guard';
import { LicenseActivationService } from '../license-activation.service';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import { Reflector } from '@nestjs/core';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { SKIP_LICENSE_CHECK } from '../../common/decorators/skip-license-check.decorator';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';

describe('LicenseGuard', () => {
  let guard: LicenseGuard;
  let licenseActivation: LicenseActivationService;
  let reflector: Reflector;

  const mockActivation = {
    find: jest.fn(),
  };

  const mockFeatureFlags = {
    getLicense: jest.fn(),
    getRuntimeStatus: jest.fn(),
  };

  const mockReflector = {
    getAllAndOverride: jest.fn(),
  };

  const createMockContext = (): ExecutionContext =>
    ({
      getHandler: () => {},
      getClass: () => {},
      switchToHttp: () => ({ getRequest: () => ({ url: '/api/some-route' }) }),
    }) as any;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockFeatureFlags.getRuntimeStatus.mockReturnValue(undefined);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LicenseGuard,
        { provide: LicenseActivationService, useValue: mockActivation },
        { provide: FeatureFlagsService, useValue: mockFeatureFlags },
        { provide: Reflector, useValue: mockReflector },
      ],
    }).compile();
    guard = module.get<LicenseGuard>(LicenseGuard);
    licenseActivation = module.get<LicenseActivationService>(
      LicenseActivationService,
    );
    reflector = module.get<Reflector>(Reflector);
  });

  it('allows when SkipLicenseCheck is set', async () => {
    mockReflector.getAllAndOverride.mockImplementation((key: string) => {
      if (key === SKIP_LICENSE_CHECK) return true;
      return null;
    });
    const result = await guard.canActivate(createMockContext());
    expect(result).toBe(true);
  });

  it('allows when route is Public', async () => {
    mockReflector.getAllAndOverride.mockImplementation((key: string) => {
      if (key === IS_PUBLIC_KEY) return true;
      return null;
    });
    const result = await guard.canActivate(createMockContext());
    expect(result).toBe(true);
  });

  it('blocks when no activation exists', async () => {
    mockReflector.getAllAndOverride.mockReturnValue(null);
    mockActivation.find.mockResolvedValue(null);
    await expect(guard.canActivate(createMockContext())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('blocks when activation is not active', async () => {
    mockReflector.getAllAndOverride.mockReturnValue(null);
    mockActivation.find.mockResolvedValue({ status: 'pending' });
    await expect(guard.canActivate(createMockContext())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('blocks when cached license is invalid (expired/revoked)', async () => {
    mockReflector.getAllAndOverride.mockReturnValue(null);
    mockActivation.find.mockResolvedValue({ status: 'active' });
    mockFeatureFlags.getLicense.mockReturnValue({
      valid: false,
      code: 'expired',
    });
    await expect(guard.canActivate(createMockContext())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('allows when activation active and cached license valid', async () => {
    mockReflector.getAllAndOverride.mockReturnValue(null);
    mockActivation.find.mockResolvedValue({ status: 'active' });
    mockFeatureFlags.getLicense.mockReturnValue({
      valid: true,
      plan: { name: 'Enterprise' },
    });
    const result = await guard.canActivate(createMockContext());
    expect(result).toBe(true);
  });

  describe('session endpoint exemptions', () => {
    const contextForUrl = (url: string): ExecutionContext =>
      ({
        getHandler: () => {},
        getClass: () => {},
        switchToHttp: () => ({ getRequest: () => ({ url }) }),
      }) as any;

    beforeEach(() => {
      mockReflector.getAllAndOverride.mockReturnValue(null);
      mockActivation.find.mockResolvedValue({
        status: 'invalid',
        errorMessage: 'expired',
      });
    });

    it.each(['/api/auth/me', '/auth/me', '/api/auth/logout', '/auth/logout'])(
      'exempts %s so a session can hydrate and sign out with an invalid license',
      async (url) => {
        await expect(guard.canActivate(contextForUrl(url))).resolves.toBe(
          true,
        );
      },
    );

    it('still blocks every other route with the same invalid license', async () => {
      await expect(
        guard.canActivate(contextForUrl('/api/products')),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('runtime licence states', () => {
    const contextFor = (method: string, url: string): ExecutionContext =>
      ({
        getHandler: () => {},
        getClass: () => {},
        switchToHttp: () => ({ getRequest: () => ({ url, method }) }),
      }) as any;

    beforeEach(() => {
      mockReflector.getAllAndOverride.mockReturnValue(null);
    });

    it.each(['trial', 'demo', 'active'])(
      'allows mutations in %s state without a DB lookup',
      async (state) => {
        mockFeatureFlags.getRuntimeStatus.mockReturnValue({
          state,
          readOnly: false,
        });
        await expect(
          guard.canActivate(contextFor('POST', '/api/products')),
        ).resolves.toBe(true);
        expect(mockActivation.find).not.toHaveBeenCalled();
      },
    );

    describe.each(['grace', 'readOnly'])('%s = admin read-only', (state) => {
      beforeEach(() => {
        mockFeatureFlags.getRuntimeStatus.mockReturnValue({
          state,
          readOnly: true,
          graceUntil: '2027-01-08T00:00:00.000Z',
        });
      });

      it.each(['GET', 'HEAD', 'OPTIONS'])('allows %s', async (method) => {
        await expect(
          guard.canActivate(contextFor(method, '/api/products')),
        ).resolves.toBe(true);
      });

      it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
        'blocks mutating %s',
        async (method) => {
          await expect(
            guard.canActivate(contextFor(method, '/api/products')),
          ).rejects.toThrow(/read-only/i);
        },
      );

      it.each([
        '/api/license/sync',
        '/api/license/activate',
        '/api/license/demo-provision',
        '/api/auth/login',
        '/auth/logout',
      ])('still allows exempt %s', async (url) => {
        await expect(
          guard.canActivate(contextFor('POST', url)),
        ).resolves.toBe(true);
      });
    });

    it('locked blocks reads too, except /license/* and /auth/*', async () => {
      mockFeatureFlags.getRuntimeStatus.mockReturnValue({
        state: 'locked',
        readOnly: false,
      });
      mockFeatureFlags.getLicense.mockReturnValue({
        valid: false,
        code: 'trial_expired',
      });
      await expect(
        guard.canActivate(contextFor('GET', '/api/products')),
      ).rejects.toThrow(/trial has ended/i);
      await expect(
        guard.canActivate(contextFor('POST', '/api/auth/login')),
      ).resolves.toBe(true);
      await expect(
        guard.canActivate(contextFor('POST', '/api/license/activate')),
      ).resolves.toBe(true);
    });
  });
});
