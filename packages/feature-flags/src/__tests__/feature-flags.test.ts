import { describe, it, expect } from 'vitest';
import { FeatureFlagsService } from '../index';

describe('FeatureFlagsService', () => {
  describe('setLicense / canUse', () => {
    it('allows feature in active set', () => {
      const svc = new FeatureFlagsService();
      svc.setLicense(['storefront', 'admin_products']);
      expect(svc.canUse('storefront')).toBe(true);
      expect(svc.canUse('admin_products')).toBe(true);
    });

    it('denies feature not in active set', () => {
      const svc = new FeatureFlagsService();
      // catalogue_v2 licenses are explicit-only; legacy licenses grandfather
      // existing surfaces (Q-L5, covered below).
      svc.setLicense(['catalogue_v2', 'storefront']);
      expect(svc.canUse('pos_system')).toBe(false);
    });

    it('grandfathers existing surfaces before any license set (Q-L5)', () => {
      const svc = new FeatureFlagsService();
      const active = svc.getActiveFeatures();
      expect(active).toContain('pos_system');
      expect(active).not.toContain('admin_unified_inbox');
    });

    it('getActiveFeatures returns the effective set (explicit + grandfathered)', () => {
      const svc = new FeatureFlagsService();
      svc.setLicense(['catalogue_v2', 'a', 'b', 'c']);
      expect(svc.getActiveFeatures()).toEqual(['catalogue_v2', 'a', 'b', 'c']);
    });

    it('legacy license: existing surfaces open, new micros closed (Q-L5)', () => {
      const svc = new FeatureFlagsService();
      svc.setLicense(['storefront', 'admin_products', 'admin_orders']);
      expect(svc.canUse('admin_warehouses')).toBe(true);
      expect(svc.canUse('pos_system')).toBe(true);
      expect(svc.canUse('admin_unified_inbox')).toBe(false);
      expect(svc.canUse('inbox_whatsapp')).toBe(false);
      expect(svc.canUse('two_factor_auth')).toBe(false);
      expect(svc.canUse('admin_payroll')).toBe(false);
    });

    it('current license (catalogue_v2) is explicit-only', () => {
      const svc = new FeatureFlagsService();
      svc.setLicense(['catalogue_v2', 'storefront']);
      expect(svc.canUse('pos_system')).toBe(false);
      expect(svc.canUse('storefront')).toBe(true);
    });
  });

  describe('initialize', () => {
    it('sets active features and returns validated list', () => {
      const svc = new FeatureFlagsService();
      const result = svc.initialize(['storefront', 'admin_products']);
      expect(result).toEqual(['storefront', 'admin_products']);
      expect(svc.canUse('storefront')).toBe(true);
    });
  });

  describe('validateDependencies', () => {
    it('keeps features with met dependencies', () => {
      const svc = new FeatureFlagsService();
      const result = svc.validateDependencies(['storefront', 'gateway_bkash']);
      expect(result).toContain('storefront');
      expect(result).toContain('gateway_bkash');
    });

    it('excludes features with unmet dependencies', () => {
      const svc = new FeatureFlagsService();
      const result = svc.validateDependencies(['gateway_bkash']);
      expect(result).not.toContain('gateway_bkash');
    });

    it('handles chain dependency — removes cascading features', () => {
      const svc = new FeatureFlagsService();
      // Two-level chain: admin_barcode_search → pos_system → admin_products
      // admin_products missing → both removed (iteration needed for 2nd level)
      const result = svc.validateDependencies([
        'admin_barcode_search',
        'pos_system',
      ]);
      expect(result).not.toContain('pos_system');
      expect(result).not.toContain('admin_barcode_search');
    });

    it('keeps features with no dependencies', () => {
      const svc = new FeatureFlagsService();
      const result = svc.validateDependencies(['storefront', 'admin_products', 'admin_orders']);
      expect(result).toEqual(['storefront', 'admin_products', 'admin_orders']);
    });

    it('iterate until stable — deps resolved when feature with shared dep excluded', () => {
      const svc = new FeatureFlagsService();
      // admin_reviews depends on storefront_reviews
      // admin_referrals depends on storefront_referral
      // Both storefront_reviews and storefront_referral depend on storefront
      // Input has all deps met → all kept
      const result = svc.validateDependencies([
        'storefront',
        'storefront_reviews',
        'storefront_referral',
        'admin_reviews',
        'admin_referrals',
      ]);
      expect(result).toEqual([
        'storefront',
        'storefront_reviews',
        'storefront_referral',
        'admin_reviews',
        'admin_referrals',
      ]);
    });
  });
});

describe('dependency enforcement (Phase 6 WS-E)', () => {
  it('micro without main is closed, with main is open', () => {
    const svc = new FeatureFlagsService();
    svc.setLicense(['catalogue_v2', 'inbox_whatsapp']);
    expect(svc.canUse('inbox_whatsapp')).toBe(false);
    svc.setLicense(['catalogue_v2', 'admin_unified_inbox', 'inbox_whatsapp']);
    expect(svc.canUse('inbox_whatsapp')).toBe(true);
    expect(svc.canUse('admin_unified_inbox')).toBe(true);
  });
});

describe('licence runtime state (trial / grace / demo / locked)', () => {
  it('defaults to uninitialized and tracks setLicenseInfo state', () => {
    const svc = new FeatureFlagsService();
    expect(svc.getRuntimeStatus().state).toBe('uninitialized');
    svc.setLicenseInfo(
      { valid: true, features: ['*'], licenseStatus: 'trial' },
      { state: 'trial', trialEndsAt: '2027-01-15T00:00:00.000Z' },
    );
    expect(svc.getRuntimeStatus()).toMatchObject({
      state: 'trial',
      readOnly: false,
      trialEndsAt: '2027-01-15T00:00:00.000Z',
    });
    expect(svc.getActiveFeatures()).toEqual(['*']);
    expect(svc.canUse('anything_at_all')).toBe(true);
  });

  it('grace keeps cached features open and reports readOnly', () => {
    const svc = new FeatureFlagsService();
    svc.setLicenseInfo(
      { valid: true, features: ['catalogue_v2', 'admin_hr'], code: 'offline_cache' },
      { state: 'grace', graceUntil: '2027-01-08T00:00:00.000Z' },
    );
    expect(svc.getRuntimeStatus()).toMatchObject({
      state: 'grace',
      readOnly: true,
      graceUntil: '2027-01-08T00:00:00.000Z',
    });
    expect(svc.canUse('admin_hr')).toBe(true);
    expect(svc.getActiveFeatures()).toContain('admin_hr');
  });

  it('locked closes every feature, including grandfathered ones', () => {
    const svc = new FeatureFlagsService();
    svc.setLicense(['storefront', 'admin_products']);
    expect(svc.canUse('pos_system')).toBe(true);
    svc.setLicenseInfo(
      { valid: false, code: 'grace_expired' },
      { state: 'locked' },
    );
    expect(svc.canUse('pos_system')).toBe(false);
    expect(svc.canUse('storefront')).toBe(false);
    expect(svc.getActiveFeatures()).toEqual([]);
  });

  it('demo state is flagged and keeps its features', () => {
    const svc = new FeatureFlagsService();
    svc.setLicenseInfo(
      { valid: true, features: ['catalogue_v2', 'admin_hr'], demo: true },
      { state: 'demo' },
    );
    expect(svc.getRuntimeStatus()).toMatchObject({ state: 'demo', demo: true });
    expect(svc.canUse('admin_hr')).toBe(true);
  });

  it('initializeWithEngine preserves grace/next-validation fields', async () => {
    const engine: any = {
      verify: async () => ({
        valid: true,
        features: ['admin_hr'],
        licenseStatus: 'active',
        graceUntil: '2027-01-08T00:00:00.000Z',
        nextValidationAfter: '2027-01-02T00:00:00.000Z',
        entitlementToken: 'tok',
      }),
      canUseFeature: () => false,
    };
    const svc = new FeatureFlagsService(engine);
    await svc.initializeWithEngine('KEY', 'example.com');
    expect(svc.getLicense()).toMatchObject({
      valid: true,
      graceUntil: '2027-01-08T00:00:00.000Z',
      nextValidationAfter: '2027-01-02T00:00:00.000Z',
      entitlementToken: 'tok',
    });
    expect(svc.getRuntimeStatus().state).toBe('active');
  });

  it('initializeWithEngine keeps the failure code and marks invalid', async () => {
    const engine: any = {
      verify: async () => ({ valid: false, code: 'unreachable' }),
      canUseFeature: () => false,
    };
    const svc = new FeatureFlagsService(engine);
    await svc.initializeWithEngine('KEY', 'example.com');
    expect(svc.getLicense()).toMatchObject({ valid: false, code: 'unreachable' });
    expect(svc.getRuntimeStatus().state).toBe('invalid');
  });
});
