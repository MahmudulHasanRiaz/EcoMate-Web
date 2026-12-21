export interface LicenseInfoResponse {
  features: string[];
  clientId?: string;
  domains?: string[];
  exp?: number;
  iat?: number;
}

export class LicenseInfo {
  features: string[];
  raw: any;

  constructor(data: { features: string[]; raw?: any }) {
    this.features = data.features;
    this.raw = data.raw;
  }

  hasFeature(key: string): boolean {
    return this.features.includes(key);
  }
}

export type ResourceLimits = Record<string, number>;

export type FeatureKind = 'main' | 'micro';

export interface FeatureFlag {
  key: string;
  enabled: boolean;
  dependencies?: string[];
  /** Shared catalogue group (multi-tenant groups A–Q; ST-specific keys keep their ST group). */
  group: string;
  /** 'micro' = separately sellable add-on on top of a main feature; 'main' otherwise. */
  kind: FeatureKind;
  /**
   * 'legacy' = key existed in EcoMate-Web before the 2026-12 parity
   * reconciliation. '2026-12-parity' = added by that reconciliation
   * (multi-tenant key, code-only key, or new ST key).
   * '2026-12-migration' = added by the Single↔Multi migration feature
   * (2026-12-21), after the parity reconciliation.
   */
  introducedIn: 'legacy' | '2026-12-parity' | '2026-12-migration';
  /**
   * Grandfathering (Boss Q-L5): when true, a LEGACY license (issued
   * before the parity catalogue, i.e. without CATALOGUE_VERSION_KEY)
   * opens this feature even though the key is absent from the license.
   * Only set for features that already exist and are reachable in
   * EcoMate-Web today, so an existing client never loses a surface it
   * uses. Not-yet-built micros are always false (closed until sold).
   * A current license (with CATALOGUE_VERSION_KEY) is explicit-only:
   * absence means closed, so defaultOpen never makes a feature unsellable.
   */
  defaultOpen: boolean;
}

export interface LicenseToken {
  clientId: string;
  features: string[];
  limits: ResourceLimits;
  domains: string[];
  exp: number;
  iat: number;
}

/**
 * Reconciled feature catalogue (Phase 0, 2026-12): multi-tenant EcoMate
 * groups/keys adopted as the shared catalogue (Boss Q-L9) + EcoMate-Web
 * specific keys kept in their ST groups. 120 keys = 99 MT + 12 ST-only + 1 admin_product_customization micro (was gated in code but missing from the catalogue, so it could never be sold or enabled)
 * + 1 Phase-4 media micro (admin_media_folders)
 * + 2 Phase-3 auth micros (email_otp_login, phone_otp_login)
 * + 3 keys already enforced in backend code but missing from this
 * catalogue (admin_import, admin_campaigns, admin_shipments)
 * + 1 new ST key (admin_support_enquiries, previously role-only)
 * + 1 migration key (migration, 2026-12-21: Single↔Multi transfer,
 *   locked in every package by default, override-only unlock).
 * Code ships to every client; the license opens groups/micros.
 */
export const FEATURES: Record<string, FeatureFlag> = {
  // ── A: Storefront (1) ──
  storefront: { key: 'storefront', enabled: true, group: 'A', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  // ── B: Public Add-ons (5) ──
  storefront_order_tracking: { key: 'storefront_order_tracking', enabled: true, dependencies: ['storefront'], group: 'B', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  storefront_flying_cart: { key: 'storefront_flying_cart', enabled: true, dependencies: ['storefront'], group: 'B', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  storefront_reviews: { key: 'storefront_reviews', enabled: true, dependencies: ['storefront'], group: 'B', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  storefront_wishlist: { key: 'storefront_wishlist', enabled: true, dependencies: ['storefront'], group: 'B', kind: 'micro', introducedIn: 'legacy', defaultOpen: false },
  storefront_referral: { key: 'storefront_referral', enabled: true, dependencies: ['storefront'], group: 'B', kind: 'micro', introducedIn: 'legacy', defaultOpen: false },
  // ── C: Storefront Enhancements (3) ──
  offline_conversion: { key: 'offline_conversion', enabled: true, group: 'C', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  pwa_setup: { key: 'pwa_setup', enabled: true, dependencies: ['storefront'], group: 'C', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  seo_suite: { key: 'seo_suite', enabled: true, dependencies: ['storefront'], group: 'C', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  // ── D: Tracking & Analytics Integrations (5) ──
  integration_ga4: { key: 'integration_ga4', enabled: true, dependencies: ['storefront'], group: 'D', kind: 'micro', introducedIn: 'legacy', defaultOpen: false },
  integration_tiktok: { key: 'integration_tiktok', enabled: true, dependencies: ['storefront'], group: 'D', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  integration_meta: { key: 'integration_meta', enabled: true, dependencies: ['storefront'], group: 'D', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  integration_google_ads: { key: 'integration_google_ads', enabled: true, dependencies: ['storefront'], group: 'D', kind: 'micro', introducedIn: 'legacy', defaultOpen: false },
  integration_clarity: { key: 'integration_clarity', enabled: true, dependencies: ['storefront'], group: 'D', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  // ── E: Core Admin — Operation (14) ──
  admin_products: { key: 'admin_products', enabled: true, group: 'E', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_orders: { key: 'admin_orders', enabled: true, group: 'E', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_customers: { key: 'admin_customers', enabled: true, group: 'E', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_brands: { key: 'admin_brands', enabled: true, dependencies: ['admin_products'], group: 'E', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_settings: { key: 'admin_settings', enabled: true, group: 'E', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_media: { key: 'admin_media', enabled: true, group: 'E', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  // Phase 4 M16 folders micro: new surface, closed until licensed
  // (defaultOpen false — grandfathering never opens it, Q-L5;
  // existing clients keep flat admin_media exactly as today).
  // Signed file delivery is NOT gated by this or any key:
  // storefront images must never break on a licence change.
  admin_media_folders: { key: 'admin_media_folders', enabled: true, dependencies: ['admin_media'], group: 'E', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  admin_users: { key: 'admin_users', enabled: true, group: 'E', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_access_presets: { key: 'admin_access_presets', enabled: true, group: 'E', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_coupons: { key: 'admin_coupons', enabled: true, dependencies: ['admin_products', 'admin_orders'], group: 'E', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_discount_campaigns: { key: 'admin_discount_campaigns', enabled: true, dependencies: ['admin_coupons'], group: 'E', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: true },
  admin_checkout_leads: { key: 'admin_checkout_leads', enabled: true, dependencies: ['admin_orders'], group: 'E', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  admin_staff_users: { key: 'admin_staff_users', enabled: true, group: 'E', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_print: { key: 'admin_print', enabled: true, dependencies: ['admin_orders'], group: 'E', kind: 'main', introducedIn: 'legacy', defaultOpen: true },
  // ── F: Product Enhancement (6) ──
  admin_size_charts: { key: 'admin_size_charts', enabled: true, dependencies: ['admin_products'], group: 'F', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_combos: { key: 'admin_combos', enabled: true, dependencies: ['admin_products'], group: 'F', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_import_products: { key: 'admin_import_products', enabled: true, dependencies: ['admin_products', 'admin_import'], group: 'F', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_price_tags: { key: 'admin_price_tags', enabled: true, dependencies: ['admin_products'], group: 'F', kind: 'main', introducedIn: 'legacy', defaultOpen: true },
  admin_product_customization: { key: 'admin_product_customization', enabled: true, dependencies: ['admin_products'], group: 'F', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  admin_reviews: { key: 'admin_reviews', enabled: true, dependencies: ['storefront_reviews'], group: 'F', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  // ── G: Supply Chain (4) ──
  admin_suppliers: { key: 'admin_suppliers', enabled: true, dependencies: ['admin_products'], group: 'G', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_purchases: { key: 'admin_purchases', enabled: true, dependencies: ['admin_suppliers', 'admin_inventory'], group: 'G', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_order_import: { key: 'admin_order_import', enabled: true, dependencies: ['admin_orders', 'admin_import'], group: 'G', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_import: { key: 'admin_import', enabled: true, dependencies: ['admin_products'], group: 'G', kind: 'main', introducedIn: '2026-12-parity', defaultOpen: true },
  // ── H: Financial (5) ──
  admin_expenses: { key: 'admin_expenses', enabled: true, group: 'H', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_payments: { key: 'admin_payments', enabled: true, dependencies: ['admin_orders'], group: 'H', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_refunds: { key: 'admin_refunds', enabled: true, dependencies: ['admin_orders'], group: 'H', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_accounting: { key: 'admin_accounting', enabled: true, group: 'H', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_financial_periods: { key: 'admin_financial_periods', enabled: true, dependencies: ['admin_accounting'], group: 'H', kind: 'main', introducedIn: 'legacy', defaultOpen: true },
  // ── I: HR & Operations (5) ──
  admin_payroll: { key: 'admin_payroll', enabled: true, group: 'I', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_employees: { key: 'admin_employees', enabled: true, group: 'I', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_tasks: { key: 'admin_tasks', enabled: true, group: 'I', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_hr: { key: 'admin_hr', enabled: true, group: 'I', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_hr_careers: { key: 'admin_hr_careers', enabled: true, dependencies: ['admin_hr'], group: 'I', kind: 'micro', introducedIn: 'legacy', defaultOpen: false },
  // ── J: Marketing & Content (22) ──
  admin_email_campaigns: { key: 'admin_email_campaigns', enabled: true, dependencies: ['admin_customers'], group: 'J', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_landing_pages: { key: 'admin_landing_pages', enabled: true, group: 'J', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  // defaultOpen true (grandfathering, Q-L5): custom HTML/CSS landing
  // mode already shipped in EcoMate-Web under admin_landing_pages
  // before this micro existed, so a legacy licence must keep it (now
  // with sandboxed JS); catalogue_v2 licences need the key explicitly.
  admin_landing_custom_code: { key: 'admin_landing_custom_code', enabled: true, dependencies: ['admin_landing_pages'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: true },
  admin_cms: { key: 'admin_cms', enabled: true, group: 'J', kind: 'main', introducedIn: '2026-12-parity', defaultOpen: true },
  admin_product_feeds: { key: 'admin_product_feeds', enabled: true, dependencies: ['admin_products'], group: 'J', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  feed_meta: { key: 'feed_meta', enabled: true, dependencies: ['admin_product_feeds'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  feed_google: { key: 'feed_google', enabled: true, dependencies: ['admin_product_feeds'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  feed_tiktok: { key: 'feed_tiktok', enabled: true, dependencies: ['admin_product_feeds'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  marketing_attribution: { key: 'marketing_attribution', enabled: true, group: 'J', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  attribution_meta: { key: 'attribution_meta', enabled: true, dependencies: ['marketing_attribution'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: true }, // defaultOpen: Meta manual connect/sync pre-dates this micro in EcoMate-Web (Phase 4 WS-B) — legacy licences keep Meta; catalogue_v2 licences buy it explicitly. Google/TikTok stay closed (not built before).
  attribution_google: { key: 'attribution_google', enabled: true, dependencies: ['marketing_attribution'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  attribution_tiktok: { key: 'attribution_tiktok', enabled: true, dependencies: ['marketing_attribution'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  admin_unified_inbox: { key: 'admin_unified_inbox', enabled: true, group: 'J', kind: 'main', introducedIn: '2026-12-parity', defaultOpen: false },
  inbox_facebook: { key: 'inbox_facebook', enabled: true, dependencies: ['admin_unified_inbox'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  inbox_instagram: { key: 'inbox_instagram', enabled: true, dependencies: ['admin_unified_inbox'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  inbox_whatsapp: { key: 'inbox_whatsapp', enabled: true, dependencies: ['admin_unified_inbox'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  inbox_tiktok: { key: 'inbox_tiktok', enabled: true, dependencies: ['admin_unified_inbox'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  inbox_website_chat: { key: 'inbox_website_chat', enabled: true, dependencies: ['admin_unified_inbox', 'storefront'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  storefront_live_chat: { key: 'storefront_live_chat', enabled: true, dependencies: ['storefront', 'admin_unified_inbox', 'inbox_website_chat'], group: 'J', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  admin_cms_pages: { key: 'admin_cms_pages', enabled: true, group: 'J', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_referrals: { key: 'admin_referrals', enabled: true, dependencies: ['storefront_referral'], group: 'J', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_campaigns: { key: 'admin_campaigns', enabled: true, group: 'J', kind: 'main', introducedIn: '2026-12-parity', defaultOpen: true },
  // ── K: Inventory & Fulfillment (11) ──
  admin_inventory: { key: 'admin_inventory', enabled: true, dependencies: ['admin_products'], group: 'K', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_advanced_inventory: { key: 'admin_advanced_inventory', enabled: true, dependencies: ['admin_inventory'], group: 'K', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  admin_warehouses: { key: 'admin_warehouses', enabled: true, dependencies: ['admin_inventory'], group: 'K', kind: 'main', introducedIn: 'legacy', defaultOpen: true },
  admin_inventory_valuation: { key: 'admin_inventory_valuation', enabled: true, dependencies: ['admin_inventory'], group: 'K', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_dispatch: { key: 'admin_dispatch', enabled: true, dependencies: ['admin_products', 'admin_orders'], group: 'K', kind: 'main', introducedIn: 'legacy', defaultOpen: true },
  admin_packing: { key: 'admin_packing', enabled: true, dependencies: ['admin_orders'], group: 'K', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_barcode_search: { key: 'admin_barcode_search', enabled: true, dependencies: ['admin_products'], group: 'K', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_incomplete_orders: { key: 'admin_incomplete_orders', enabled: true, dependencies: ['admin_orders'], group: 'K', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_global_search: { key: 'admin_global_search', enabled: true, group: 'K', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_tracking: { key: 'admin_tracking', enabled: true, group: 'K', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_shipments: { key: 'admin_shipments', enabled: true, dependencies: ['admin_orders'], group: 'K', kind: 'main', introducedIn: '2026-12-parity', defaultOpen: true },
  // ── L: Courier Services (7) ──
  courier_steadfast: { key: 'courier_steadfast', enabled: true, dependencies: ['admin_products', 'admin_orders'], group: 'L', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  courier_pathao: { key: 'courier_pathao', enabled: true, dependencies: ['admin_products', 'admin_orders'], group: 'L', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  courier_redx: { key: 'courier_redx', enabled: true, dependencies: ['admin_products', 'admin_orders'], group: 'L', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  courier_carrybee: { key: 'courier_carrybee', enabled: true, dependencies: ['admin_products', 'admin_orders'], group: 'L', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  admin_courier_settlement: { key: 'admin_courier_settlement', enabled: true, dependencies: ['admin_accounting', 'admin_orders'], group: 'L', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_courier: { key: 'admin_courier', enabled: true, dependencies: ['admin_orders'], group: 'L', kind: 'main', introducedIn: '2026-12-parity', defaultOpen: true },
  multiple_courier_accounts: { key: 'multiple_courier_accounts', enabled: true, dependencies: ['admin_courier'], group: 'L', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  // ── M: Payment Gateways (9) ──
  gateway_bkash: { key: 'gateway_bkash', enabled: true, dependencies: ['storefront'], group: 'M', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  gateway_nagad: { key: 'gateway_nagad', enabled: true, dependencies: ['storefront'], group: 'M', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  gateway_rocket: { key: 'gateway_rocket', enabled: true, dependencies: ['storefront'], group: 'M', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  gateway_sslcommerz: { key: 'gateway_sslcommerz', enabled: true, dependencies: ['storefront'], group: 'M', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  gateway_surjopay: { key: 'gateway_surjopay', enabled: true, dependencies: ['storefront'], group: 'M', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  gateway_aamarpay: { key: 'gateway_aamarpay', enabled: true, dependencies: ['storefront'], group: 'M', kind: 'micro', introducedIn: 'legacy', defaultOpen: true },
  gateway_manual: { key: 'gateway_manual', enabled: true, group: 'M', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: true },
  gateway_cod: { key: 'gateway_cod', enabled: true, group: 'M', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: true },
  gateway_piprapay: { key: 'gateway_piprapay', enabled: true, dependencies: ['storefront'], group: 'M', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  // ── N: Admin Tools (6) ──
  admin_notifications: { key: 'admin_notifications', enabled: true, group: 'N', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_blocking: { key: 'admin_blocking', enabled: true, group: 'N', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_analytics: { key: 'admin_analytics', enabled: true, group: 'N', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_activity_logs: { key: 'admin_activity_logs', enabled: true, group: 'N', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_help_center: { key: 'admin_help_center', enabled: true, group: 'N', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  admin_support_enquiries: { key: 'admin_support_enquiries', enabled: true, group: 'N', kind: 'main', introducedIn: '2026-12-parity', defaultOpen: true },
  // ── O: Infrastructure (10) ──
  pos_system: { key: 'pos_system', enabled: true, dependencies: ['admin_products'], group: 'O', kind: 'main', introducedIn: 'legacy', defaultOpen: true },
  smtp_server: { key: 'smtp_server', enabled: true, group: 'O', kind: 'main', introducedIn: 'legacy', defaultOpen: true },
  s3_storage: { key: 's3_storage', enabled: true, group: 'O', kind: 'main', introducedIn: 'legacy', defaultOpen: true },
  db_backup: { key: 'db_backup', enabled: true, group: 'O', kind: 'main', introducedIn: 'legacy', defaultOpen: true },
  // Migration (Single↔Multi transfer, beside Backup): group O with
  // db_backup/smtp/s3 infrastructure; kind 'main' — standalone
  // capability, not an add-on on top of another main. NO dependency:
  // an override-only unlock must open on its own (a db_backup
  // dependency would keep an explicitly granted migration closed on
  // catalogue_v2 licences without db_backup). defaultOpen false —
  // locked in ALL packages (incl. legacy grandfathering); only an
  // explicit per-licence override opens it. Super-Admin-only is
  // enforced by role gates in backend/admin, not by this catalogue.
  migration: { key: 'migration', enabled: true, group: 'O', kind: 'main', introducedIn: '2026-12-migration', defaultOpen: false },
  custom_domain: { key: 'custom_domain', enabled: true, group: 'O', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  mobile_distribution: { key: 'mobile_distribution', enabled: true, dependencies: ['storefront'], group: 'O', kind: 'main', introducedIn: 'legacy', defaultOpen: false },
  mobile_distribution_admin: { key: 'mobile_distribution_admin', enabled: true, dependencies: ['mobile_distribution'], group: 'O', kind: 'micro', introducedIn: 'legacy', defaultOpen: false },
  mobile_distribution_pos: { key: 'mobile_distribution_pos', enabled: true, dependencies: ['mobile_distribution'], group: 'O', kind: 'micro', introducedIn: 'legacy', defaultOpen: false },
  image_resize_proxy: { key: 'image_resize_proxy', enabled: true, group: 'O', kind: 'main', introducedIn: 'legacy', defaultOpen: true },
  // ── P: External Stores (4) ──
  admin_stores: { key: 'admin_stores', enabled: true, dependencies: ['admin_products', 'admin_orders'], group: 'P', kind: 'main', introducedIn: '2026-12-parity', defaultOpen: false },
  admin_woocommerce_stores: { key: 'admin_woocommerce_stores', enabled: true, dependencies: ['admin_stores', 'admin_products', 'admin_orders'], group: 'P', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  admin_shopify_stores: { key: 'admin_shopify_stores', enabled: true, dependencies: ['admin_stores', 'admin_products', 'admin_orders'], group: 'P', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  admin_custom_stores: { key: 'admin_custom_stores', enabled: true, dependencies: ['admin_stores', 'admin_products', 'admin_orders'], group: 'P', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  // ── Q: Account & Security (3) ──
  // Phase 3 auth micros: new surfaces, closed until licensed
  // (defaultOpen false — grandfathering never opens them, Q-L5).
  // Demo/dev exercise them via SKIP_LICENSE_CHECK=true or a licence
  // carrying the keys; existing clients lose nothing.
  two_factor_auth: { key: 'two_factor_auth', enabled: true, group: 'Q', kind: 'main', introducedIn: '2026-12-parity', defaultOpen: false },
  email_otp_login: { key: 'email_otp_login', enabled: true, group: 'Q', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
  phone_otp_login: { key: 'phone_otp_login', enabled: true, group: 'Q', kind: 'micro', introducedIn: '2026-12-parity', defaultOpen: false },
};

export const FEATURE_KEYS = Object.keys(FEATURES);

/**
 * Dependency lookup derived from FEATURES — the single source of truth.
 * The previous hand-maintained map disagreed with FEATURES (e.g.
 * admin_barcode_search, couriers); the derived map cannot drift.
 */
export const DEPENDENCY_MAP: Record<string, string[]> = Object.fromEntries(
  Object.values(FEATURES)
    .filter((feature) => feature.dependencies?.length)
    .map((feature) => [feature.key, [...(feature.dependencies as string[])]]),
);

/**
 * Marker a license issued against the reconciled (2026-12 parity)
 * catalogue must carry in its features list. Its presence switches
 * resolution from grandfathered-legacy to explicit-only. Until the
 * license issuer (StackMate) adds it, every existing license
 * is legacy and behaves exactly as before this reconciliation, except
 * that previously-ungated existing surfaces stay open (defaultOpen)
 * and not-yet-built micros stay closed.
 */
export const CATALOGUE_VERSION_KEY = 'catalogue_v2';

/**
 * Rename/split aliases: holding any listed key also opens the target.
 * Existing licenses in the wild keep opening the same features.
 * - admin_cms (MT) vs admin_cms_pages (ST): same CMS feature; backend
 *   already gates on admin_cms, catalogue previously listed only
 *   admin_cms_pages. Both keys stay valid, each opens the other.
 * - admin_import / admin_campaigns / admin_shipments: keys already
 *   enforced in backend code, absent from the old catalogue; the
 *   catalogue keys a license would actually have been issued with
 *   open them.
 */
export const FEATURE_ALIASES: Record<string, string[]> = {
  admin_cms: ['admin_cms_pages'],
  admin_cms_pages: ['admin_cms'],
  admin_import: ['admin_import_products', 'admin_order_import'],
  admin_campaigns: ['admin_email_campaigns'],
  admin_shipments: ['admin_dispatch'],
};

export function isLegacyLicense(features: readonly string[]): boolean {
  return !features.includes(CATALOGUE_VERSION_KEY) && !features.includes('*');
}

/**
 * Single resolution rule for every surface (backend guard, admin
 * locked+upgrade UI, storefront hide). Order:
 * 1. '*' opens everything.
 * 2. Explicit key opens.
 * 3. Alias key opens (rename/split safety for licenses in the wild).
 * 4. Legacy license + defaultOpen key opens (grandfathering, Q-L5).
 * Otherwise closed — including every not-yet-built micro.
 */
export function resolveFeatureAccess(
  features: readonly string[],
  featureKey: string,
): boolean {
  if (features.includes('*')) return true;
  if (features.includes(featureKey)) {
    // Dependency enforcement (Phase 6 WS-E audit): an explicitly issued
    // micro without its main must NOT open — e.g. a licence listing
    // inbox_whatsapp without admin_unified_inbox. Dependencies resolve
    // by this same rule, recursively.
    return dependenciesMet(features, featureKey);
  }
  // Aliases are a legacy-licence rename safety net ONLY. On a
  // catalogue_v2 licence every key is explicit: disabling admin_cms
  // while admin_cms_pages stays enabled must actually lock admin_cms
  // (2026-12-18 118-key audit — alias bypass made 5 keys un-disableable).
  const aliases = FEATURE_ALIASES[featureKey];
  if (
    isLegacyLicense(features) &&
    aliases?.some((alias) => features.includes(alias))
  ) {
    return true;
  }
  if (isLegacyLicense(features) && FEATURES[featureKey]?.defaultOpen) {
    // Grandfathered surfaces stay open exactly as before, even when a
    // legacy licence never listed the dependency key explicitly
    // (admin_warehouses/admin_landing_custom_code fixtures).
    return true;
  }
  return false;
}

/** Every catalogue dependency of featureKey resolves open. */
export function dependenciesMet(
  features: readonly string[],
  featureKey: string,
  seen: ReadonlySet<string> = new Set(),
): boolean {
  const deps = DEPENDENCY_MAP[featureKey] ?? [];
  return deps.every(
    (dep) =>
      !seen.has(dep) &&
      resolveFeatureAccess(features, dep),
  );
}

/**
 * Effective open set for UI/status: explicit keys + alias-opened keys +
 * grandfathered defaultOpen keys (legacy licenses). '*' is preserved
 * as ['*'] — every consumer treats it as "all features open".
 */
export function effectiveFeatures(features: readonly string[]): string[] {
  if (features.includes('*')) return ['*'];
  const open = new Set(features);
  for (const key of FEATURE_KEYS) {
    // Explicit-but-dependency-unmet keys must not leak to UI/status:
    // canUse() resolves them closed, so the effective set must too.
    if (resolveFeatureAccess(features, key)) open.add(key);
    else open.delete(key);
  }
  return [...open];
}

