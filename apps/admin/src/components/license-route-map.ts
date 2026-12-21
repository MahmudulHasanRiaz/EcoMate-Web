/**
 * Pathname-prefix -> licence feature for the central direct-route guard.
 *
 * Sidebar hiding is not a guard (2026-12-18 all-feature audit): typing a
 * URL rendered the page shell for features removed from the licence
 * while the backend 403'd its API. The authenticated layout resolves
 * the current pathname through this map (longest prefix wins) and
 * renders the locked + upgrade state instead of the page.
 *
 * Exempt (no entry): overviews, personal settings/profile, licence
 * settings/activation (recovery path must always work), security
 * dashboard, errors, auth settings (OTP/TOTP rows show their own
 * locked state), apps hub (cards are individually gated), scanner
 * (barcode feature gates its API; shell is a camera view).
 */
export const LICENSE_ROUTE_FEATURES: ReadonlyArray<readonly [string, string]> = [
  // ── Operational ──
  ['/op/orders/incomplete-leads', 'admin_incomplete_orders'],
  ['/op/orders', 'admin_orders'],
  ['/op/print/price-labels', 'admin_price_tags'],
  ['/op/print', 'admin_print'],
  ['/op/products', 'admin_products'],
  ['/op/categories', 'admin_products'],
  ['/op/attributes', 'admin_products'],
  ['/op/tags', 'admin_products'],
  ['/op/brands', 'admin_brands'],
  ['/op/combos', 'admin_combos'],
  ['/op/size-charts', 'admin_size_charts'],
  ['/op/import-products', 'admin_import_products'],
  ['/op/import-orders', 'admin_order_import'],
  ['/op/customers', 'admin_customers'],
  ['/op/coupons', 'admin_coupons'],
  ['/op/campaigns', 'admin_campaigns'],
  ['/op/marketing/attribution', 'marketing_attribution'],
  ['/op/marketing', 'marketing_attribution'],
  ['/op/scanner', 'admin_barcode_search'],
  ['/op/landing-pages', 'admin_landing_pages'],
  ['/op/referrals', 'admin_referrals'],
  ['/op/reviews', 'admin_reviews'],
  ['/op/media', 'admin_media'],
  ['/op/inventory/valuation', 'admin_inventory_valuation'],
  ['/op/inventory/warehouses', 'admin_warehouses'],
  ['/op/inventory', 'admin_inventory'],
  ['/op/suppliers', 'admin_suppliers'],
  ['/op/purchases', 'admin_purchases'],
  ['/op/expenses', 'admin_expenses'],
  ['/op/expense-categories', 'admin_expenses'],
  ['/op/accounting', 'admin_accounting'],
  ['/op/payments', 'admin_payments'],
  ['/op/transactions', 'admin_payments'],
  ['/op/refunds', 'admin_refunds'],
  ['/op/returns', 'admin_orders'],
  ['/op/exchanges', 'admin_orders'],
  ['/op/analytics', 'admin_analytics'],
  ['/op/inbox', 'admin_unified_inbox'],
  // Sales Channels overview is the internal-channel hub (storefront,
  // POS, showrooms); only external-store surfaces need admin_stores.
  ['/op/sales-channels/sync-center', 'admin_stores'],
  ['/op/sales-channels/stores', 'admin_stores'],
  ['/op/shipments', 'admin_shipments'],
  ['/op/dispatch', 'admin_dispatch'],
  ['/op/packing', 'admin_packing'],
  ['/op/courier-settlement', 'admin_courier_settlement'],
  ['/op/support-enquiries', 'admin_support_enquiries'],
  ['/op/blocked', 'admin_blocking'],
  ['/op/tasks', 'admin_tasks'],
  ['/op/employees', 'admin_employees'],
  ['/op/payroll', 'admin_payroll'],
  ['/op/help-center', 'admin_help_center'],
  // ── Monitoring ──
  ['/mon/analytics', 'admin_analytics'],
  ['/mon/activity-logs', 'admin_activity_logs'],
  ['/mon/backup', 'db_backup'],
  ['/mon/migration', 'migration'],
  ['/mon/blocking-settings', 'admin_blocking'],
  ['/mon/notifications', 'admin_notifications'],
  ['/mon/pages', 'admin_cms_pages'],
  ['/mon/marketing/catalog', 'admin_product_feeds'],
  ['/mon/help-center', 'admin_help_center'],
  ['/mon/users/presets', 'admin_access_presets'],
  ['/mon/users', 'admin_users'],
  // Settings subroutes with their own feature. Licence + auth +
  // personal stay exempt; general settings need admin_settings.
  ['/mon/settings/smtp', 'smtp_server'],
  ['/mon/settings/storage', 's3_storage'],
  ['/mon/settings/price-label', 'admin_price_tags'],
  ['/mon/settings/mobile', 'mobile_distribution'],
  ['/mon/settings/gateways', 'admin_payments'],
  ['/mon/settings/courier', 'admin_courier'],
  ['/mon/settings/inbox', 'admin_unified_inbox'],
  ['/mon/settings/menu', 'admin_cms'],
  ['/mon/settings/homepage', 'admin_cms'],
  ['/mon/settings/tracking', 'admin_tracking'],
  ['/mon/settings/branding', 'admin_settings'],
  ['/mon/settings/general', 'admin_settings'],
  ['/mon/settings/inventory', 'admin_inventory'],
  ['/mon/settings/shipping', 'admin_shipments'],
  ['/mon/settings/store-locations', 'admin_cms'],
  ['/mon/settings/order-statuses', 'admin_orders'],
  ['/mon/settings/store-locations', 'admin_settings'],
  // Internal website settings follow the internal storefront itself
  // (Boss rule): a storefront holder manages their website without
  // admin_settings; general/system/branding stay admin_settings.
  ['/mon/settings/storefront', 'storefront'],
  ['/mon/settings/system', 'admin_settings'],
  // ── HR ──
  ['/hr/careers', 'admin_hr_careers'],
  ['/hr/payroll', 'admin_payroll'],
  ['/hr/commissions', 'admin_hr'],
  ['/hr/employees', 'admin_employees'],
  ['/hr/users', 'admin_users'],
  ['/hr/presets', 'admin_access_presets'],
  ['/hr/help', 'admin_help_center'],
  ['/hr', 'admin_hr'],
]

/** Longest-prefix match; null = exempt route. */
export function licenseFeatureForPath(pathname: string): string | null {
  let best: string | null = null
  let bestLength = -1
  for (const [prefix, feature] of LICENSE_ROUTE_FEATURES) {
    if (
      (pathname === prefix || pathname.startsWith(`${prefix}/`)) &&
      prefix.length > bestLength
    ) {
      best = feature
      bestLength = prefix.length
    }
  }
  return best
}
