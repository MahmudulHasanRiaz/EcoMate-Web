import { Test, TestingModule } from '@nestjs/testing';
import {
  LicenseService,
  normalizeDomain,
  nextValidationDelayMs,
  computeGraceUntil,
  TRIAL_SETTING_KEY,
} from '../license.service';
import { ForbiddenException } from '@nestjs/common';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import { ConfigService } from '@nestjs/config';
import { LicenseActivationService } from '../license-activation.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CacheService } from '../../cache/cache.service';
import { CachePurgeService } from '../../cache-purge/cache-purge.service';

describe('LicenseService', () => {
  let service: LicenseService;
  let flags: FeatureFlagsService;

  const mockActivation = {
    find: jest.fn(),
    getDecryptedCredentials: jest.fn(),
    activate: jest.fn(),
    updateLicenseInfo: jest.fn(),
    deactivate: jest.fn(),
  };

  const mockPrisma = {
    license: {
      findFirst: jest.fn(),
      upsert: jest.fn(),
    },
    systemSetting: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
    product: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    isRestoreWriteBlocked: jest.fn().mockResolvedValue(false),
  };

  /** Mutable env map read through ConfigService. */
  const configValues: Record<string, string> = {};
  const mockConfig = {
    get: (key: string) => configValues[key] ?? null,
  };

  /** Engine stub whose verify() result is set per test. */
  const mockEngine = {
    verify: jest.fn(),
    validate: jest.fn(),
    setInstallationId: jest.fn(),
    canUseFeature: (license: any, key: string) =>
      license?.features?.includes(key) ?? false,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    for (const k of Object.keys(configValues)) delete configValues[k];
    for (const k of [
      'STACKMATE_API_URL',
      'KEYMATE_API_URL',
      'STACKMATE_PRODUCT_CODE',
      'LICENSE_TRIAL_ENABLED',
      'LICENSE_DEMO_MODE',
      'SKIP_LICENSE_CHECK',
    ]) {
      delete process.env[k];
    }
    mockPrisma.isRestoreWriteBlocked.mockResolvedValue(false);
    mockActivation.find.mockResolvedValue(null);
    mockPrisma.systemSetting.findUnique.mockResolvedValue(null);
    mockPrisma.systemSetting.upsert.mockResolvedValue({});
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LicenseService,
        {
          provide: FeatureFlagsService,
          useFactory: () => new FeatureFlagsService(mockEngine as any),
        },
        { provide: ConfigService, useValue: mockConfig },
        { provide: LicenseActivationService, useValue: mockActivation },
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();
    service = module.get<LicenseService>(LicenseService);
    flags = module.get<FeatureFlagsService>(FeatureFlagsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('getStatus returns active property', () => {
    const status = service.getStatus();
    expect(status).toHaveProperty('active');
  });

  it('activateWithKeymate handles engine unavailable', async () => {
    // No LicenseEngine injected — initializeWithEngine reports engine_unavailable.
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LicenseService,
        {
          provide: FeatureFlagsService,
          useFactory: () => new FeatureFlagsService(),
        },
        { provide: ConfigService, useValue: mockConfig },
        { provide: LicenseActivationService, useValue: mockActivation },
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();
    const svc = module.get<LicenseService>(LicenseService);
    const result = await svc.activateWithKeymate('test-key', 'test.com');
    expect(result.success).toBe(false);
    expect(result.error).toBe('engine_unavailable');
  });

  describe('normalizeDomain', () => {
    it('lowercases and strips the port', () => {
      expect(normalizeDomain('Store.Example.com:4000')).toBe(
        'store.example.com',
      );
    });

    it('keeps IPv6 literals intact', () => {
      expect(normalizeDomain('[::1]:4000')).toBe('[::1]');
    });

    it('returns undefined for empty input', () => {
      expect(normalizeDomain('')).toBeUndefined();
      expect(normalizeDomain(null)).toBeUndefined();
    });
  });

  describe('sync()', () => {
    const validLicense = {
      valid: true,
      features: ['admin_hr'],
      plan: { name: 'Test' },
      expiry: null,
    };

    beforeEach(() => {
      mockActivation.find.mockResolvedValue({
        id: 'singleton',
        status: 'invalid',
        errorMessage: 'unreachable',
      });
      mockActivation.getDecryptedCredentials.mockResolvedValue({
        licenseKey: 'KEY-1',
        keymateUrl: 'https://keymate',
        domain: 'licensed.example.com',
        apiKey: undefined,
        licenseInfo: null,
        status: 'invalid',
        errorMessage: 'unreachable',
      });
    });

    it('recovers from status=invalid and re-validates the stored key', async () => {
      mockEngine.validate.mockResolvedValue(validLicense);
      const result = await service.sync('current.example.com');

      expect(result.success).toBe(true);
      // The deadlock guard: the stored key was re-verified even though the row
      // was invalid, and the success was persisted with a fresh check-in.
      expect(mockActivation.activate).toHaveBeenCalledWith(
        expect.objectContaining({ licenseKey: 'KEY-1' }),
      );
      expect(mockActivation.updateLicenseInfo).toHaveBeenCalled();
      // Revalidation is validate-only: activate (verify) would consume a
      // new StackMate seat and fail ACTIVATION_LIMIT_REACHED at limit 1.
      expect(mockEngine.verify).not.toHaveBeenCalled();
      // Sync returns EFFECTIVE features top-level so the admin purges its
      // cached feature set automatically (removed features must not stay
      // usable from stale cache until reload).
      expect((result as any).features).toEqual(
        expect.arrayContaining(['admin_hr']),
      );
    });

    it('falls back to activate only when installation is not active', async () => {
      mockEngine.validate.mockResolvedValue({
        valid: false,
        code: 'installation_not_active',
      });
      mockEngine.verify.mockResolvedValue(validLicense);
      const result = await service.sync('current.example.com');
      expect(result.success).toBe(true);
      expect(mockEngine.validate).toHaveBeenCalledTimes(1);
      expect(mockEngine.verify).toHaveBeenCalledTimes(1);
    });

    it('persists a stable installation id and presents it to the engine', async () => {
      mockEngine.validate.mockResolvedValue(validLicense);
      await service.sync('current.example.com');
      expect(mockPrisma.systemSetting.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { key: 'license_installation_id' },
          create: expect.objectContaining({
            key: 'license_installation_id',
            value: expect.any(String),
          }),
        }),
      );
      expect(mockEngine.setInstallationId).toHaveBeenCalledWith(
        expect.any(String),
      );
      // Second sync reuses the cached id: no second mint.
      const minted = mockEngine.setInstallationId.mock.calls[0][0];
      mockPrisma.systemSetting.upsert.mockClear();
      await service.sync('current.example.com');
      expect(mockPrisma.systemSetting.upsert).not.toHaveBeenCalled();
      expect(mockEngine.setInstallationId).toHaveBeenLastCalledWith(minted);
    });

    it('tries the current domain first and falls back to the stored domain on mismatch', async () => {
      mockEngine.validate
        .mockResolvedValueOnce({ valid: false, code: 'domain_mismatch' })
        .mockResolvedValueOnce(validLicense);

      const result = await service.sync('current.example.com');

      expect(result.success).toBe(true);
      expect(mockEngine.validate.mock.calls[0][1]).toBe('current.example.com');
      expect(mockEngine.validate.mock.calls[1][1]).toBe('licensed.example.com');
    });

    it('persists only terminal failures; transient codes leave the row untouched', async () => {
      mockEngine.validate.mockResolvedValue({
        valid: false,
        code: 'unreachable',
      });
      const result = await service.sync('current.example.com');

      expect(result.success).toBe(false);
      expect(mockActivation.deactivate).not.toHaveBeenCalled();
    });

    it('persists terminal failures like expired', async () => {
      mockEngine.validate.mockResolvedValue({ valid: false, code: 'expired' });
      const result = await service.sync('current.example.com');

      expect(result.success).toBe(false);
      expect(mockActivation.deactivate).toHaveBeenCalledWith('expired');
    });

    it('real StackMate row with leaked demo flag still calls validate', async () => {
      // Regression: licenseInfo.demo=true on a real row localised sync
      // (local demo re-verify, StackMate last-seen never moved, All
      // preset stayed offered). keymateUrl is authoritative.
      mockActivation.find.mockResolvedValue({
        id: 'singleton',
        status: 'active',
        keymateUrl: 'https://sm.commercians.com/api/v1',
        licenseInfo: { demo: true, features: ['*'] },
      });
      mockActivation.getDecryptedCredentials.mockResolvedValue({
        licenseKey: 'KEY-1',
        keymateUrl: 'https://sm.commercians.com/api/v1',
        domain: 'licensed.example.com',
        apiKey: null,
        licenseInfo: { demo: true, features: ['*'] },
        status: 'active',
      });
      mockEngine.validate.mockResolvedValue(validLicense);
      const result: any = await service.sync('licensed.example.com');
      expect(mockEngine.validate).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(true);
      expect(result.source).toBe('stackmate');
      expect(result.validated).toBe(true);
    });

    it('demo-local sync reports validated=false, never StackMate success', async () => {
      configValues.LICENSE_DEMO_MODE = 'true';
      // No stored activation yet: the sync describe's beforeEach seeds a
      // real-licence row, and demoProvision rightly refuses to overwrite
      // a real licence (403) — clear it so the demo preset can provision.
      mockActivation.find.mockResolvedValue(null);
      mockActivation.activate.mockResolvedValue({});
      await service.demoProvision({ features: '*' }, 'demo.example.com');
      const stored = mockActivation.activate.mock.calls.at(-1)[0];
      mockActivation.find.mockResolvedValue({
        id: 'singleton',
        status: 'active',
        keymateUrl: 'demo://local',
        domain: 'demo.example.com',
        licenseInfo: stored.licenseInfo,
      });
      mockActivation.getDecryptedCredentials.mockResolvedValue({
        licenseKey: stored.licenseKey,
        keymateUrl: 'demo://local',
        domain: 'demo.example.com',
        apiKey: null,
        licenseInfo: stored.licenseInfo,
        status: 'active',
      });
      const result: any = await service.sync('demo.example.com');
      expect(mockEngine.validate).not.toHaveBeenCalled();
      expect(result.source).toBe('demo-local');
      expect(result.validated).toBe(false);
      expect(result.message).toMatch(/did not contact StackMate/);
      service.onModuleDestroy();
    });

    it('reports not_found honestly when no row exists', async () => {
      mockActivation.find.mockResolvedValue(null);
      const result = await service.sync();

      expect(result.success).toBe(false);
      expect(result.error).toBe('not_found');
      expect(mockEngine.validate).not.toHaveBeenCalled();
    });
  });

  describe("'*' wildcard license", () => {
    it('keeps the wildcard in getActiveFeatures instead of collapsing to []', () => {
      flags.setLicense(['*']);
      // A '*' license must stay open everywhere; dropping it silently closed
      // every feature for the whole install.
      expect(flags.getActiveFeatures()).toEqual(['*']);
    });

    it('permits every feature key when the license carries the wildcard', () => {
      flags.setLicense(['*']);
      expect(flags.canUse('admin_hr')).toBe(true);
      expect(flags.canUse('admin_payroll')).toBe(true);
      expect(flags.canUse('anything_at_all')).toBe(true);
    });

    it('surfaces the wildcard at the top level of /license/status', () => {
      flags.setLicense(['*']);
      const status = service.getStatus();
      expect(status.active).toBe(true);
      expect(status.features).toEqual(['*']);
    });

    it('still gates individual features on a non-wildcard license', () => {
      flags.setLicense(['admin_hr']);
      expect(flags.canUse('admin_hr')).toBe(true);
      expect(flags.canUse('admin_payroll')).toBe(false);
      // getStatus returns EFFECTIVE features (explicit + grandfathered),
      // exactly what the guards allow — not just the raw licence list.
      expect(service.getStatus().features).toEqual(flags.getActiveFeatures());
      expect(service.getStatus().features).toContain('admin_hr');
    });
  });

  describe('StackMate env + status', () => {
    it('derives dashboardUrl from STACKMATE_API_URL', () => {
      configValues.STACKMATE_API_URL =
        'https://stackmate.example.com/api/v1/saas';
      expect(service.getStatus().dashboardUrl).toBe(
        'https://stackmate.example.com',
      );
      expect(service.stackmateUrl()).toBe(
        'https://stackmate.example.com/api/v1/saas',
      );
      expect(service.productCode()).toBe('ecomate');
    });

    it('falls back to legacy KEYMATE_API_URL and honours product code', () => {
      configValues.KEYMATE_API_URL = 'https://legacy.example.com/v1/saas';
      configValues.STACKMATE_PRODUCT_CODE = 'ecomate-pro';
      expect(service.stackmateUrl()).toBe(
        'https://legacy.example.com/v1/saas',
      );
      expect(service.getStatus().dashboardUrl).toBe(
        'https://legacy.example.com',
      );
      expect(service.productCode()).toBe('ecomate-pro');
    });

    it('activateWithStackMate stores the StackMate URL in the keymateUrl column', async () => {
      configValues.STACKMATE_API_URL = 'https://stackmate.example.com/api/v1';
      mockEngine.verify.mockResolvedValue({
        valid: true,
        features: ['admin_hr'],
        plan: { name: 'Growth' },
      });
      mockActivation.activate.mockResolvedValue({});
      const result = await service.activateWithStackMate(
        'KEY-9',
        'store.example.com',
      );
      expect(result.success).toBe(true);
      expect(result.state).toBe('active');
      expect(mockActivation.activate).toHaveBeenCalledWith(
        expect.objectContaining({
          licenseKey: 'KEY-9',
          keymateUrl: 'https://stackmate.example.com/api/v1',
        }),
      );
      service.onModuleDestroy();
    });
  });

  describe('trial (fresh install)', () => {
    beforeEach(() => {
      mockActivation.find.mockResolvedValue(null);
    });
    afterEach(() => service.onModuleDestroy());

    it('records trial start once and opens all features for 30 days', async () => {
      await service.onModuleInit();
      expect(mockPrisma.systemSetting.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { key: TRIAL_SETTING_KEY },
          create: expect.objectContaining({ key: TRIAL_SETTING_KEY }),
        }),
      );
      const status = service.getStatus();
      expect(status.state).toBe('trial');
      expect(status.active).toBe(true);
      expect(status.readOnly).toBe(false);
      expect(status.features).toEqual(['*']);
      const ends = new Date(status.trialEndsAt as string).getTime();
      expect(ends - Date.now()).toBeGreaterThan(29 * 24 * 3600 * 1000);
      expect(ends - Date.now()).toBeLessThanOrEqual(30 * 24 * 3600 * 1000);
    });

    it('does not restart the trial clock on reboot', async () => {
      const started = new Date(Date.now() - 10 * 24 * 3600 * 1000);
      mockPrisma.systemSetting.findUnique.mockResolvedValue({
        key: TRIAL_SETTING_KEY,
        value: started.toISOString(),
      });
      await service.onModuleInit();
      expect(mockPrisma.systemSetting.upsert).not.toHaveBeenCalled();
      const status = service.getStatus();
      expect(status.state).toBe('trial');
      expect(status.trialEndsAt).toBe(
        new Date(started.getTime() + 30 * 24 * 3600 * 1000).toISOString(),
      );
    });

    it('expired trial locks with no features', async () => {
      const started = new Date(Date.now() - 31 * 24 * 3600 * 1000);
      mockPrisma.systemSetting.findUnique.mockResolvedValue({
        key: TRIAL_SETTING_KEY,
        value: started.toISOString(),
      });
      await service.onModuleInit();
      const status = service.getStatus();
      expect(status.state).toBe('locked');
      expect(status.active).toBe(false);
      expect(status.features).toEqual([]);
      expect(status.code).toBe('trial_expired');
    });

    it('LICENSE_TRIAL_ENABLED=false requires activation immediately', async () => {
      configValues.LICENSE_TRIAL_ENABLED = 'false';
      await service.onModuleInit();
      expect(mockPrisma.systemSetting.upsert).not.toHaveBeenCalled();
      expect(service.getStatus().state).toBe('uninitialized');
      expect(service.getStatus().active).toBe(false);
    });
  });

  describe('cached licence grace (StackMate unreachable)', () => {
    const cachedInfo = (daysAgo: number) => ({
      valid: true,
      features: ['catalogue_v2', 'admin_hr'],
      plan: { name: 'Growth' },
      expiry: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString(),
      lastCheckIn: new Date(
        Date.now() - daysAgo * 24 * 3600 * 1000,
      ).toISOString(),
    });

    const bootWithCache = async (daysAgo: number) => {
      const info = cachedInfo(daysAgo);
      mockActivation.find.mockResolvedValue({
        id: 'singleton',
        status: 'active',
        keymateUrl: 'https://stackmate.example.com/api/v1',
        domain: 'store.example.com',
        licenseInfo: info,
        lastCheckIn: new Date(info.lastCheckIn),
        expiresAt: new Date(info.expiry),
      });
      mockActivation.getDecryptedCredentials.mockResolvedValue({
        licenseKey: 'KEY-1',
        keymateUrl: 'https://stackmate.example.com/api/v1',
        domain: 'store.example.com',
        apiKey: undefined,
        licenseInfo: info,
        status: 'active',
      });
      mockEngine.validate.mockResolvedValue({
        valid: false,
        code: 'unreachable',
      });
      await service.onModuleInit();
    };

    afterEach(() => service.onModuleDestroy());

    it('within 7-day grace: state grace, read-only, cached features open', async () => {
      await bootWithCache(2);
      const status = service.getStatus();
      expect(status.state).toBe('grace');
      expect(status.readOnly).toBe(true);
      expect(status.active).toBe(true);
      expect(status.features).toContain('admin_hr');
      expect(status.graceUntil).toBeTruthy();
      // Transient failure never persists invalid.
      expect(mockActivation.deactivate).not.toHaveBeenCalled();
    });

    it('after grace: locked, no features, row still not deactivated', async () => {
      await bootWithCache(8);
      const status = service.getStatus();
      expect(status.state).toBe('locked');
      expect(status.active).toBe(false);
      expect(status.features).toEqual([]);
      expect(mockActivation.deactivate).not.toHaveBeenCalled();
    });

    it('computeGraceUntil uses the earlier of lastCheckIn/expiry + 7d', () => {
      const lastCheckIn = new Date('2026-12-01T00:00:00.000Z');
      const expiry = new Date('2026-12-03T00:00:00.000Z');
      expect(
        computeGraceUntil({ lastCheckIn, expiresAt: expiry }, {})?.toISOString(),
      ).toBe('2026-12-08T00:00:00.000Z');
      expect(
        computeGraceUntil(
          { lastCheckIn },
          { graceUntil: '2026-12-20T00:00:00.000Z' },
        )?.toISOString(),
      ).toBe('2026-12-20T00:00:00.000Z');
    });
  });

  describe('periodic revalidation', () => {
    afterEach(() => {
      service.onModuleDestroy();
      jest.useRealTimers();
    });

    it('nextValidationDelayMs parses ISO / epoch / duration, defaults 6h', () => {
      const now = Date.parse('2026-12-16T00:00:00.000Z');
      expect(nextValidationDelayMs(undefined, now)).toBe(6 * 3600 * 1000);
      expect(
        nextValidationDelayMs('2026-12-16T01:00:00.000Z', now),
      ).toBe(3600 * 1000);
      expect(nextValidationDelayMs(now / 1000 + 3600, now)).toBe(3600 * 1000);
      expect(nextValidationDelayMs(3600, now)).toBe(3600 * 1000);
      expect(nextValidationDelayMs('garbage', now)).toBe(6 * 3600 * 1000);
    });

    it('revalidates on the timer at nextValidationAfter, not per request', async () => {
      jest.useFakeTimers();
      const info = {
        valid: true,
        features: ['admin_hr'],
        plan: { name: 'Growth' },
      };
      mockActivation.find.mockResolvedValue({
        id: 'singleton',
        status: 'active',
        keymateUrl: 'https://stackmate.example.com/api/v1',
        domain: 'store.example.com',
        licenseInfo: info,
      });
      mockActivation.getDecryptedCredentials.mockResolvedValue({
        licenseKey: 'KEY-1',
        keymateUrl: 'https://stackmate.example.com/api/v1',
        domain: 'store.example.com',
        apiKey: undefined,
        licenseInfo: info,
        status: 'active',
      });
      mockActivation.updateLicenseInfo.mockResolvedValue({});
      mockEngine.validate.mockResolvedValue({
        ...info,
        nextValidationAfter: new Date(Date.now() + 3600 * 1000).toISOString(),
      });

      await service.onModuleInit();
      expect(mockEngine.validate).toHaveBeenCalledTimes(1);
      expect(service.getStatus().state).toBe('active');

      await jest.advanceTimersByTimeAsync(3600 * 1000);
      expect(mockEngine.validate).toHaveBeenCalledTimes(2);
    });
  });

  describe('demo provisioning', () => {
    afterEach(() => service.onModuleDestroy());

    it('403s when LICENSE_DEMO_MODE is not true', async () => {
      await expect(
        service.demoProvision({}, 'demo.example.com'),
      ).rejects.toThrow(ForbiddenException);
      expect(mockActivation.activate).not.toHaveBeenCalled();
    });

    it('refuses All preset when a real StackMate licence is stored', async () => {
      configValues.LICENSE_DEMO_MODE = 'true';
      mockActivation.find.mockResolvedValue({
        id: 'singleton',
        status: 'active',
        keymateUrl: 'https://sm.commercians.com/api/v1',
        domain: 'demo.example.com',
        licenseInfo: { valid: true, features: ['admin_hr'] },
      });
      await expect(
        service.demoProvision({ features: '*' }, 'demo.example.com'),
      ).rejects.toThrow(ForbiddenException);
      expect(mockActivation.activate).not.toHaveBeenCalled();
    });

    it('issues a local demo entitlement and stores demo://local activation', async () => {
      configValues.LICENSE_DEMO_MODE = 'true';
      mockActivation.activate.mockResolvedValue({});
      const result = await service.demoProvision(
        { features: ['catalogue_v2', 'admin_hr'], days: 7 },
        'Demo.Example.com:4000',
        'user-1',
        '203.0.113.9',
      );
      expect(result.success).toBe(true);
      expect(result.state).toBe('demo');
      const stored = mockActivation.activate.mock.calls[0][0];
      expect(stored.keymateUrl).toBe('demo://local');
      expect(stored.domain).toBe('demo.example.com');
      expect(stored.licenseInfo.demo).toBe(true);
      expect(stored.licenseInfo.entitlementToken).toEqual(expect.any(String));
      expect(stored.licenseInfo.publicJwk).toEqual(expect.any(Object));
      const status = service.getStatus();
      expect(status.state).toBe('demo');
      expect(status.demo).toBe(true);
      expect(status.features).toContain('admin_hr');
      // Token material never leaks through status.
      expect((status as any).license.entitlementToken).toBeUndefined();
      expect((status as any).license.publicJwk).toBeUndefined();
    });

    it('None preset (features []) locks every gated feature, never all-open', async () => {
      configValues.LICENSE_DEMO_MODE = 'true';
      mockActivation.activate.mockResolvedValue({});
      const result = await service.demoProvision(
        { features: [], days: 7 },
        'demo.example.com',
      );
      expect(result.features).toEqual(['catalogue_v2']);
      const stored = mockActivation.activate.mock.calls[0][0];
      expect(stored.licenseInfo.features).toEqual(['catalogue_v2']);
      const status = service.getStatus();
      expect(status.features).toEqual(['catalogue_v2']);
      expect(status.features).not.toContain('admin_unified_inbox');
      expect(status.features).not.toContain('admin_stores');
    });

    it('boot re-verifies a stored demo licence without network', async () => {
      configValues.LICENSE_DEMO_MODE = 'true';
      mockActivation.activate.mockResolvedValue({});
      await service.demoProvision(
        { features: ['catalogue_v2', 'admin_hr'], days: 7 },
        'demo.example.com',
      );
      const stored = mockActivation.activate.mock.calls[0][0];

      // Fresh service/flags, as after a restart.
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          LicenseService,
          {
            provide: FeatureFlagsService,
            useFactory: () => new FeatureFlagsService(mockEngine as any),
          },
          { provide: ConfigService, useValue: mockConfig },
          { provide: LicenseActivationService, useValue: mockActivation },
          { provide: PrismaService, useValue: mockPrisma },
        ],
      }).compile();
      const rebooted = module.get<LicenseService>(LicenseService);
      mockActivation.find.mockResolvedValue({
        id: 'singleton',
        status: 'active',
        keymateUrl: 'demo://local',
        domain: 'demo.example.com',
        licenseInfo: stored.licenseInfo,
      });
      mockActivation.getDecryptedCredentials.mockResolvedValue({
        licenseKey: stored.licenseKey,
        keymateUrl: 'demo://local',
        domain: 'demo.example.com',
        apiKey: undefined,
        licenseInfo: stored.licenseInfo,
        status: 'active',
      });
      mockEngine.verify.mockClear();
      await rebooted.onModuleInit();
      expect(mockEngine.verify).not.toHaveBeenCalled();
      expect(rebooted.getStatus().state).toBe('demo');
      expect(rebooted.getStatus().features).toContain('admin_hr');
      rebooted.onModuleDestroy();
    });
  });
  describe('storefront licence cache invalidation (no manual purge)', () => {
    it('deletes backend config cache and revalidates storefront config tag', async () => {
      const cache = { delete: jest.fn().mockResolvedValue(undefined) };
      const cachePurge = {
        revalidateStorefront: jest
          .fn()
          .mockResolvedValue({ status: 'purged', detail: '' }),
      };
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          LicenseService,
          {
            provide: FeatureFlagsService,
            useFactory: () => new FeatureFlagsService(mockEngine as any),
          },
          { provide: ConfigService, useValue: mockConfig },
          { provide: LicenseActivationService, useValue: mockActivation },
          { provide: PrismaService, useValue: mockPrisma },
          { provide: CacheService, useValue: cache },
          { provide: CachePurgeService, useValue: cachePurge },
        ],
      }).compile();
      const svc = module.get<LicenseService>(LicenseService);
      (svc as any).invalidateStorefrontLicenseCache();
      // Fire-and-forget: flush microtasks.
      await new Promise((r) => setImmediate(r));
      expect(cache.delete).toHaveBeenCalledWith('storefront:config');
      expect(cachePurge.revalidateStorefront).toHaveBeenCalledWith(
        undefined,
        ['config'],
      );
      svc.onModuleDestroy();
    });
  });
});
