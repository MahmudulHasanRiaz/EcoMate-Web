import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiGet = vi.fn();
vi.mock('@/lib/api-client', () => ({
  default: { get: (...args: unknown[]) => apiGet(...args) },
}));

import {
  hasLicenseFeature,
  getLicenseFeaturesFresh,
  getStorefrontConfig,
} from '@/lib/api/storefront-config';

describe('hasLicenseFeature (license wildcard)', () => {
  it("opens every feature for the '*' plan", () => {
    expect(hasLicenseFeature({ licenseFeatures: ['*'] }, 'admin_combos')).toBe(true);
    expect(hasLicenseFeature({ licenseFeatures: ['*'] }, 'storefront_wishlist')).toBe(true);
    expect(hasLicenseFeature({ licenseFeatures: ['*'] }, 'anything_at_all')).toBe(true);
  });

  it('matches exact features without wildcard', () => {
    const config = { licenseFeatures: ['admin_combos'] };
    expect(hasLicenseFeature(config, 'admin_combos')).toBe(true);
    expect(hasLicenseFeature(config, 'storefront_wishlist')).toBe(false);
  });

  it('denies safely on missing config', () => {
    expect(hasLicenseFeature(null, 'admin_combos')).toBe(false);
    expect(hasLicenseFeature(undefined, 'admin_combos')).toBe(false);
    expect(hasLicenseFeature({}, 'admin_combos')).toBe(false);
  });
});

describe('getLicenseFeaturesFresh (no-purge licence self-heal)', () => {
  // Braces matter: mockReset() returns the mock, and a hook returning a
  // function makes vitest call it as teardown — that re-invoked apiGet
  // with the rejecting implementation and failed CI #992 as an
  // unhandled 'network' rejection even though the code catches it.
  beforeEach(() => {
    apiGet.mockReset();
  });

  it('returns the fresh effective set from /license/status', async () => {
    apiGet.mockResolvedValue({
      data: { active: true, features: ['storefront_wishlist', 'gateway_bkash'] },
    });
    await expect(getLicenseFeaturesFresh()).resolves.toEqual([
      'storefront_wishlist',
      'gateway_bkash',
    ]);
    expect(apiGet).toHaveBeenCalledWith('/license/status');
  });

  it('returns null on failure so the SSR set stands (never lock on error)', async () => {
    apiGet.mockRejectedValue(new Error('network'));
    await expect(getLicenseFeaturesFresh()).resolves.toBeNull();
  });

  it('returns null on a malformed payload', async () => {
    apiGet.mockResolvedValue({ data: { features: 'storefront_wishlist' } });
    await expect(getLicenseFeaturesFresh()).resolves.toBeNull();
  });
});

describe('getStorefrontConfig cumulative licence syncs', () => {
  beforeEach(() => { apiGet.mockReset(); });
  it('refetches every call so successive syncs are seen', async () => {
    apiGet.mockResolvedValueOnce({ data: { licenseFeatures: [] } });
    apiGet.mockResolvedValueOnce({ data: { licenseFeatures: ['storefront_wishlist'] } });
    apiGet.mockResolvedValueOnce({ data: { licenseFeatures: [] } });
    await expect(getStorefrontConfig()).resolves.toMatchObject({ licenseFeatures: [] });
    await expect(getStorefrontConfig()).resolves.toMatchObject({ licenseFeatures: ['storefront_wishlist'] });
    await expect(getStorefrontConfig()).resolves.toMatchObject({ licenseFeatures: [] });
    expect(apiGet).toHaveBeenCalledTimes(3);
  });
});
