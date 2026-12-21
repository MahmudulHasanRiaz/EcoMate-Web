import { ForbiddenException } from '@nestjs/common';
import { REQUIRES_FEATURE_KEY } from '@ecomate/feature-flags';
import {
  STOREFRONT_SETTING_KEYS,
  SystemSettingsController,
} from '../system-settings.controller';

describe('SystemSettingsController', () => {
  it('adds RequiresFeature(admin_settings) on getAll', () => {
    const meta = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      SystemSettingsController.prototype.getAll,
    );
    expect(meta).toBe('admin_settings');
  });

  it('adds RequiresFeature(s3_storage) on getStorageConfig', () => {
    const meta = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      SystemSettingsController.prototype.getStorageConfig,
    );
    expect(meta).toBe('s3_storage');
  });

  it('adds RequiresFeature(admin_settings) on set', () => {
    const meta = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      SystemSettingsController.prototype.set,
    );
    expect(meta).toBe('admin_settings');
  });

  // Website-settings gate: scoped storefront endpoints follow the
  // internal storefront feature; general getAll/set stay admin_settings
  // (asserted above).
  it('adds RequiresFeature(storefront) on getStorefrontSettings', () => {
    const meta = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      SystemSettingsController.prototype.getStorefrontSettings,
    );
    expect(meta).toBe('storefront');
  });

  it('adds RequiresFeature(storefront) on setStorefrontSetting', () => {
    const meta = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      SystemSettingsController.prototype.setStorefrontSetting,
    );
    expect(meta).toBe('storefront');
  });

  it('adds RequiresFeature(smtp_server) on getSmtpSettings', () => {
    const meta = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      SystemSettingsController.prototype.getSmtpSettings,
    );
    expect(meta).toBe('smtp_server');
  });

  it('adds RequiresFeature(smtp_server) on updateSmtpSettings', () => {
    const meta = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      SystemSettingsController.prototype.updateSmtpSettings,
    );
    expect(meta).toBe('smtp_server');
  });

  it('adds RequiresFeature(smtp_server) on testSmtp', () => {
    const meta = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      SystemSettingsController.prototype.testSmtp,
    );
    expect(meta).toBe('smtp_server');
  });

  it('does not add RequiresFeature on public getPublicBranding', () => {
    const meta = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      SystemSettingsController.prototype.getPublicBranding,
    );
    expect(meta).toBeUndefined();
  });

  it('does not add RequiresFeature on public getStorefrontConfig', () => {
    const meta = Reflect.getMetadata(
      REQUIRES_FEATURE_KEY,
      SystemSettingsController.prototype.getStorefrontConfig,
    );
    expect(meta).toBeUndefined();
  });

  describe('getStorefrontConfig blocked-phone message', () => {
    function mockController(
      settings: { key: string; value: string }[] = [],
    ) {
      const prisma = {
        systemSetting: { findMany: jest.fn().mockResolvedValue(settings) },
        shippingOption: { findMany: jest.fn().mockResolvedValue([]) },
        shippingZoneGroup: { findMany: jest.fn().mockResolvedValue([]) },
        paymentOption: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const cache = {
        get: jest.fn().mockResolvedValue(null),
        getStale: jest.fn(),
        set: jest.fn(),
      };
      return new SystemSettingsController(
        prisma as any,
        {} as any,
        {} as any,
        {} as any,
        cache as any,
        { canUse: jest.fn().mockReturnValue(true), getActiveFeatures: jest.fn().mockReturnValue(['storefront_wishlist']) } as any,
        {
          revalidateStorefront: jest.fn().mockResolvedValue({
            status: 'purged',
            detail: '',
          }),
        } as any,
      );
    }

    it('falls back to the default message when no key is configured', async () => {
      const cfg = await mockController().getStorefrontConfig();
      expect(cfg.order.blockedPhoneMessage).toBe(
        'This phone number has been blocked. Please contact support.',
      );
    });

    it('attaches fresh effective licenseFeatures to the config payload', async () => {
      const cfg = await mockController().getStorefrontConfig();
      expect(cfg.licenseFeatures).toEqual(['storefront_wishlist']);
    });

    it('overwrites a stale cached licenseFeatures on the cached path', async () => {
      const ctrl: any = mockController();
      ctrl.cache.get.mockResolvedValue({
        store: { name: 'Cached' },
        licenseFeatures: [],
      });
      const cfg = await ctrl.getStorefrontConfig();
      expect(cfg.licenseFeatures).toEqual(['storefront_wishlist']);
    });

    it('uses the configured blocked_phone_message value', async () => {
      const ctrl = mockController([
        { key: 'blocked_phone_message', value: 'Your number is on hold. Call us.' },
      ]);
      const cfg = await ctrl.getStorefrontConfig();
      expect(cfg.order.blockedPhoneMessage).toBe(
        'Your number is on hold. Call us.',
      );
    });
  });

  describe('POST :key payments.* admin-only guard', () => {
    function mockSetController() {
      const prisma = {
        systemSetting: {
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: jest
            .fn()
            .mockImplementation(async ({ create }: any) => create),
        },
      };
      const cache = { delete: jest.fn().mockResolvedValue(undefined) };
      const ctrl = new SystemSettingsController(
        prisma as any,
        {} as any,
        {} as any,
        {} as any,
        cache as any,
        { canUse: jest.fn().mockReturnValue(true), getActiveFeatures: jest.fn().mockReturnValue(['storefront_wishlist']) } as any,
        {
          revalidateStorefront: jest.fn().mockResolvedValue({
            status: 'purged',
            detail: '',
          }),
        } as any,
      );
      return { ctrl, prisma, cache };
    }

    it.each(['payments.editAllowed', 'payments.staffAutoVerified'])(
      'employee write to %s → 403',
      async (key) => {
        const { ctrl, prisma } = mockSetController();
        await expect(
          ctrl.set(key, { value: 'true' }, { role: 'employee' } as any),
        ).rejects.toThrow(ForbiddenException);
        expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
      },
    );

    it('anonymous/roleless write to payments.* → 403 (fail-closed)', async () => {
      const { ctrl, prisma } = mockSetController();
      await expect(
        ctrl.set('payments.editAllowed', { value: 'true' }, undefined),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
    });

    it.each([{ role: 'admin' }, { role: 'superadmin' }])(
      'admin write to payments.editAllowed → ok ($role)',
      async (user) => {
        const { ctrl, prisma } = mockSetController();
        const res = await ctrl.set(
          'payments.editAllowed',
          { value: 'true' },
          user as any,
        );
        expect(res).toEqual({ key: 'payments.editAllowed', value: 'true' });
        expect(prisma.systemSetting.upsert).toHaveBeenCalledWith({
          where: { key: 'payments.editAllowed' },
          create: { key: 'payments.editAllowed', value: 'true' },
          update: { value: 'true' },
        });
      },
    );

    it('employee write to a non-payments key → ok (authz unchanged)', async () => {
      const { ctrl, prisma } = mockSetController();
      const res = await ctrl.set(
        'store_name',
        { value: 'EcoMate' },
        { role: 'employee' } as any,
      );
      expect(res).toEqual({ key: 'store_name', value: 'EcoMate' });
      expect(prisma.systemSetting.upsert).toHaveBeenCalled();
    });
  });

  describe('scoped storefront-settings allowlist', () => {
    function mockScopedController(rows: { key: string; value: string }[] = []) {
      const prisma = {
        systemSetting: {
          findMany: jest.fn().mockResolvedValue(rows),
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: jest
            .fn()
            .mockImplementation(async ({ create }: any) => create),
        },
      };
      const cache = { delete: jest.fn().mockResolvedValue(undefined) };
      const ctrl = new SystemSettingsController(
        prisma as any,
        {} as any,
        {} as any,
        {} as any,
        cache as any,
        { canUse: jest.fn().mockReturnValue(true) } as any,
        { revalidateStorefront: jest.fn().mockResolvedValue({}) } as any,
      );
      return { ctrl, prisma };
    }

    it('allowlist is exactly the rendered storefront sections (40 keys, no dupes)', () => {
      expect(STOREFRONT_SETTING_KEYS).toHaveLength(40);
      expect(new Set(STOREFRONT_SETTING_KEYS).size).toBe(40);
      // General / smtp / courier-calibration sections are not on the
      // storefront page and must stay behind their own gates.
      for (const key of [
        'app_name',
        'maintenance_mode',
        'admin_email',
        'smtp_host',
        'smtp_pass',
        'pathao_rating_calibration',
        'canonical_domain',
        'menu_config',
      ]) {
        expect(STOREFRONT_SETTING_KEYS).not.toContain(key);
      }
    });

    it('read returns only allowlisted keys, queried by allowlist', async () => {
      const { ctrl, prisma } = mockScopedController([
        { key: 'store_name', value: 'EcoMate' },
        // Even if the DB layer returned these, they must not leak.
        { key: 'smtp_pass', value: 'hunter2' },
        { key: 'payments.editAllowed', value: 'true' },
      ]);
      const res = await ctrl.getStorefrontSettings();
      expect(res).toEqual({ store_name: 'EcoMate' });
      expect(prisma.systemSetting.findMany).toHaveBeenCalledWith({
        where: { key: { in: [...STOREFRONT_SETTING_KEYS] } },
      });
    });

    it.each([
      'smtp_pass',
      'app_name',
      'canonical_domain',
      'payments.editAllowed',
      'tracking_meta_access_token',
      'menu_config',
      'pathao_rating_calibration',
      'storage_r2_secret',
    ])('write to non-storefront key %s -> 403, no upsert', async (key) => {
      const { ctrl, prisma } = mockScopedController();
      await expect(
        ctrl.setStorefrontSetting(key, { value: 'x' }, { role: 'admin' } as any),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
    });

    it('write to an allowlisted storefront key -> ok', async () => {
      const { ctrl, prisma } = mockScopedController();
      const res = await ctrl.setStorefrontSetting(
        'store_name',
        { value: 'EcoMate' },
        { role: 'employee' } as any,
      );
      expect(res).toEqual({ key: 'store_name', value: 'EcoMate' });
      expect(prisma.systemSetting.upsert).toHaveBeenCalled();
    });

    it('default_variant_selected keeps its admin-only role check', async () => {
      const { ctrl, prisma } = mockScopedController();
      await expect(
        ctrl.setStorefrontSetting(
          'default_variant_selected',
          { value: 'false' },
          { role: 'employee' } as any,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.systemSetting.upsert).not.toHaveBeenCalled();
      const res = await ctrl.setStorefrontSetting(
        'default_variant_selected',
        { value: 'false' },
        { role: 'admin' } as any,
      );
      expect(res).toEqual({ key: 'default_variant_selected', value: 'false' });
    });
  });

  // SECURITY lock-in (2026-10-25, F9): getAll must never leak secrets.
  describe('getAll secret redaction', () => {
    it('redacts smtp_pass and tracking tokens, keeps presence flags', async () => {
      const prisma = {
        systemSetting: {
          findMany: jest.fn().mockResolvedValue([
            { key: 'smtp_pass', value: 'hunter2' },
            { key: 'tracking_meta_access_token', value: 'EAAB-secret' },
            {
              key: 'tracking_meta_destinations',
              value: JSON.stringify([
                { name: 'Main', accessToken: 'EAAB-dest' },
              ]),
            },
            { key: 'store_name', value: 'EcoMate' },
          ]),
        },
      };
      const ctrl = new SystemSettingsController(
        prisma as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      const res: any = await ctrl.getAll();
      expect(res['smtp_pass']).toBe('********');
      expect(res['tracking_meta_access_token']).toBe('');
      expect(res['tracking_meta_access_token_set']).toBe('true');
      const dests = JSON.parse(res['tracking_meta_destinations']);
      expect(dests[0].accessToken).toBe('');
      expect(dests[0].hasAccessToken).toBe(true);
      expect(res['store_name']).toBe('EcoMate');
    });
  });
});
