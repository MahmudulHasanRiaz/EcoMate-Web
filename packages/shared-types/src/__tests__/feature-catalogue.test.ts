import { describe, it, expect } from 'vitest';
import {
  FEATURES,
  FEATURE_KEYS,
  CATALOGUE_VERSION_KEY,
  resolveFeatureAccess,
  dependenciesMet,
  effectiveFeatures,
  isLegacyLicense,
} from '../license-types';

// A license issued before the 2026-12 parity catalogue: no marker,
// none of the new keys. This is the grandfathering (Q-L5) fixture —
// it must behave exactly as it did before the reconciliation.
const LEGACY = ['storefront', 'admin_products', 'admin_orders', 'admin_cms_pages', 'admin_email_campaigns', 'admin_import_products'];
// A license issued against the reconciled catalogue.
const CURRENT = [CATALOGUE_VERSION_KEY, 'storefront', 'admin_products', 'admin_orders'];

describe('reconciled catalogue', () => {
  it('contains every multi-tenant key plus ST-specific keys', () => {
    for (const k of ['admin_unified_inbox', 'inbox_whatsapp', 'two_factor_auth', 'email_otp_login', 'phone_otp_login', 'gateway_piprapay', 'admin_stores', 'feed_meta', 'attribution_google']) {
      expect(FEATURES).toHaveProperty(k);
    }
    for (const k of ['pwa_setup', 'seo_suite', 'mobile_distribution', 'admin_cms_pages', 'admin_help_center']) {
      expect(FEATURES).toHaveProperty(k);
    }
  });

  it('every key has group/kind/introducedIn/defaultOpen and valid dependencies', () => {
    for (const f of Object.values(FEATURES)) {
      expect(f.group).toMatch(/^[A-Q]$/);
      expect(['main', 'micro']).toContain(f.kind);
      for (const dep of f.dependencies ?? []) expect(FEATURE_KEYS).toContain(dep);
    }
  });
});

describe('grandfathering (Q-L5)', () => {
  it('legacy license keeps existing surfaces open (defaultOpen)', () => {
    for (const k of ['admin_warehouses', 'admin_dispatch', 'pos_system', 'db_backup', 'admin_courier', 'gateway_cod', 'gateway_manual', 'admin_support_enquiries', 'attribution_meta', 'admin_landing_custom_code']) { // attribution_meta + landing custom: pre-date their micros (Phase 4 WS-B/WS-D grandfather)
      expect(resolveFeatureAccess(LEGACY, k)).toBe(true);
    }
  });

  it('legacy license does NOT open not-yet-built micros', () => {
    for (const k of ['admin_unified_inbox', 'inbox_whatsapp', 'inbox_facebook', 'admin_stores', 'admin_shopify_stores', 'two_factor_auth', 'email_otp_login', 'phone_otp_login', 'integration_clarity', 'gateway_piprapay', 'admin_media_folders', 'attribution_google', 'attribution_tiktok', 'feed_google', 'multiple_courier_accounts', 'admin_checkout_leads', 'admin_advanced_inventory', 'storefront_live_chat', 'migration']) {
      expect(resolveFeatureAccess(LEGACY, k)).toBe(false);
    }
  });

  it('legacy license does not open pre-existing keys it never had', () => {
    expect(resolveFeatureAccess(LEGACY, 'admin_payroll')).toBe(false);
    expect(resolveFeatureAccess(LEGACY, 'admin_hr')).toBe(false);
  });

  it('rename/split aliases: old keys open the same features', () => {
    expect(resolveFeatureAccess(LEGACY, 'admin_cms')).toBe(true); // via admin_cms_pages
    expect(resolveFeatureAccess(['admin_cms'], 'admin_cms_pages')).toBe(true);
    expect(resolveFeatureAccess(LEGACY, 'admin_campaigns')).toBe(true); // via admin_email_campaigns
    expect(resolveFeatureAccess(LEGACY, 'admin_import')).toBe(true); // via admin_import_products
    expect(resolveFeatureAccess(['admin_dispatch'], 'admin_shipments')).toBe(true);
  });

  it('catalogue_v2 license needs admin_landing_custom_code explicitly (legacy grandfathered above)', () => {
    expect(resolveFeatureAccess(CURRENT, 'admin_landing_custom_code')).toBe(false);
    expect(resolveFeatureAccess([...CURRENT, 'admin_landing_pages', 'admin_landing_custom_code'], 'admin_landing_custom_code')).toBe(true);
  });

  it('current license is explicit-only: defaultOpen no longer applies', () => {
    expect(isLegacyLicense(CURRENT)).toBe(false);
    expect(resolveFeatureAccess(CURRENT, 'pos_system')).toBe(false);
    expect(resolveFeatureAccess(CURRENT, 'admin_warehouses')).toBe(false);
    expect(resolveFeatureAccess([...CURRENT, 'pos_system'], 'pos_system')).toBe(true);
  });

  it('media folders micro: legacy closed, explicit opens, admin_media intact', () => {
    expect(resolveFeatureAccess(LEGACY, 'admin_media_folders')).toBe(false);
    expect(resolveFeatureAccess([...CURRENT, 'admin_media', 'admin_media_folders'], 'admin_media_folders')).toBe(true);
    // Existing clients keep the flat media library they already have.
    expect(resolveFeatureAccess(['admin_media'], 'admin_media')).toBe(true);
  });

  it('store micros need admin_stores main (Phase 7 dependency fix)', () => {
    for (const micro of ['admin_shopify_stores', 'admin_woocommerce_stores', 'admin_custom_stores']) {
      expect(resolveFeatureAccess([...CURRENT, micro], micro)).toBe(false);
      expect(resolveFeatureAccess([...CURRENT, 'admin_stores', micro], micro)).toBe(true);
    }
  });

  it("'*' opens everything, including closed micros", () => {
    expect(resolveFeatureAccess(['*'], 'admin_unified_inbox')).toBe(true);
    expect(effectiveFeatures(['*'])).toEqual(['*']);
  });

  it('effectiveFeatures expands grandfathered + alias keys for UI/status', () => {
    const eff = effectiveFeatures(LEGACY);
    expect(eff).toContain('admin_cms');
    expect(eff).toContain('pos_system');
    expect(eff).not.toContain('admin_unified_inbox');
  });
});

describe('dependency enforcement (Phase 6 WS-E)', () => {
  it('explicit inbox micro without admin_unified_inbox stays closed', () => {
    expect(resolveFeatureAccess(['catalogue_v2', 'inbox_whatsapp'], 'inbox_whatsapp')).toBe(false);
    expect(resolveFeatureAccess(['inbox_whatsapp'], 'inbox_whatsapp')).toBe(false);
    expect(dependenciesMet(['inbox_whatsapp'], 'inbox_whatsapp')).toBe(false);
  });

  it('micro with its main (and storefront where required) opens', () => {
    expect(
      resolveFeatureAccess(['catalogue_v2', 'admin_unified_inbox', 'inbox_whatsapp'], 'inbox_whatsapp'),
    ).toBe(true);
    expect(
      resolveFeatureAccess(['catalogue_v2', 'admin_unified_inbox', 'inbox_website_chat'], 'inbox_website_chat'),
    ).toBe(false); // storefront dependency missing
    expect(
      resolveFeatureAccess(
        ['catalogue_v2', 'storefront', 'admin_unified_inbox', 'inbox_website_chat', 'storefront_live_chat'],
        'storefront_live_chat',
      ),
    ).toBe(true);
  });

  it('grandfathered defaultOpen surfaces keep opening without explicit deps', () => {
    expect(resolveFeatureAccess(LEGACY, 'admin_warehouses')).toBe(true);
    expect(resolveFeatureAccess(LEGACY, 'admin_landing_custom_code')).toBe(true);
    expect(resolveFeatureAccess([], 'pos_system')).toBe(true);
  });
});

describe('2026-12-18 all-feature audit', () => {
  it('catalogue has 120 keys including admin_product_customization and migration', () => {
    expect(FEATURE_KEYS).toHaveLength(120);
    expect(FEATURES).toHaveProperty('admin_product_customization');
    expect(resolveFeatureAccess([...CURRENT, 'admin_products'], 'admin_product_customization')).toBe(false);
    expect(
      resolveFeatureAccess([...CURRENT, 'admin_products', 'admin_product_customization'], 'admin_product_customization'),
    ).toBe(true);
  });

  it('migration: locked by default everywhere, override-only unlock', () => {
    // Group O (Infrastructure, beside db_backup), main, no dependency.
    expect(FEATURES.migration).toMatchObject({
      group: 'O', kind: 'main', introducedIn: '2026-12-migration', defaultOpen: false,
    });
    expect(FEATURES.migration.dependencies).toBeUndefined();
    // Legacy grandfathering never opens it; catalogue_v2 explicit-only.
    expect(resolveFeatureAccess(LEGACY, 'migration')).toBe(false);
    expect(resolveFeatureAccess(CURRENT, 'migration')).toBe(false);
    expect(effectiveFeatures(LEGACY)).not.toContain('migration');
    // Explicit per-licence override opens it on its own (no db_backup needed).
    expect(resolveFeatureAccess([...CURRENT, 'migration'], 'migration')).toBe(true);
    expect(resolveFeatureAccess(['migration'], 'migration')).toBe(true);
  });

  it('aliases do not bypass an explicit catalogue_v2 disable', () => {
    // Alias source present, target deliberately not granted: stays closed.
    expect(resolveFeatureAccess(['catalogue_v2', 'admin_cms_pages'], 'admin_cms')).toBe(false);
    expect(resolveFeatureAccess(['catalogue_v2', 'admin_email_campaigns'], 'admin_campaigns')).toBe(false);
    expect(resolveFeatureAccess(['catalogue_v2', 'admin_dispatch'], 'admin_shipments')).toBe(false);
    expect(
      resolveFeatureAccess(['catalogue_v2', 'admin_products', 'admin_import', 'admin_import_products'], 'admin_import'),
    ).toBe(true);
    // Legacy licences keep the alias behaviour.
    expect(resolveFeatureAccess(['admin_cms_pages'], 'admin_cms')).toBe(true);
  });

  it('newly gated pre-existing surfaces: legacy grandfathered, v2 explicit', () => {
    for (const k of [
      'storefront_order_tracking', 'storefront_flying_cart', 'storefront_reviews',
      'pwa_setup', 'seo_suite', 'integration_meta', 'integration_tiktok',
      'admin_discount_campaigns', 'admin_print', 'admin_price_tags',
      'admin_financial_periods', 'smtp_server', 's3_storage',
      'image_resize_proxy', 'courier_steadfast', 'courier_pathao',
      'gateway_bkash', 'gateway_nagad', 'gateway_sslcommerz',
    ]) {
      expect(resolveFeatureAccess(LEGACY, k), k).toBe(true);
      expect(resolveFeatureAccess(CURRENT, k), k).toBe(false);
    }
  });

  it('import micros need the admin_import umbrella', () => {
    expect(
      resolveFeatureAccess(['catalogue_v2', 'admin_products', 'admin_import_products'], 'admin_import_products'),
    ).toBe(false);
    expect(
      resolveFeatureAccess(
        ['catalogue_v2', 'admin_products', 'admin_import', 'admin_import_products'],
        'admin_import_products',
      ),
    ).toBe(true);
    expect(
      resolveFeatureAccess(['catalogue_v2', 'admin_orders', 'admin_order_import'], 'admin_order_import'),
    ).toBe(false);
  });
});

describe('grouped cycle: live chat chain + effective leak', () => {
  it('live chat needs website chat too', () => {
    expect(resolveFeatureAccess(['catalogue_v2','storefront','admin_unified_inbox','storefront_live_chat'],'storefront_live_chat')).toBe(false);
    expect(effectiveFeatures(['catalogue_v2','storefront','admin_unified_inbox','storefront_live_chat'])).not.toContain('storefront_live_chat');
    expect(effectiveFeatures(['catalogue_v2','storefront','admin_unified_inbox','inbox_website_chat','storefront_live_chat'])).toContain('storefront_live_chat');
  });
  it('explicit micro without main excluded from effective set', () => {
    expect(effectiveFeatures(['catalogue_v2','inbox_whatsapp'])).not.toContain('inbox_whatsapp');
  });
});
