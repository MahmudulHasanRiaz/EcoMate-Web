# Licence feature matrix — 2026-12-18 all-feature audit

Catalogue: **120 keys** (119 + `migration`, Single↔Multi transfer, 2026-12-21 — locked in every package by default, per-licence override only, Super Admin only; earlier: 118 + `admin_product_customization`, which was gated in code but missing from the catalogue).
Enforcement columns = literal feature-key reference in non-test code (backend guard/service, admin UI gate, storefront gate, POS).
Dynamic per-provider keys (`courier_*`, `feed_*`, `gateway_*`) are enforced via template/map lookups; their literals appear in allowlists/maps.

## No-surface keys (do not sell as working in-app features)

- `admin_advanced_inventory` — no distinct surface; transfers/reports live under `admin_inventory`, valuation/warehouses have own keys.
- `custom_domain` — deployment-level (DNS/SSL); no in-app domain mapping.
- `offline_conversion` — offline Purchase capture gated; the sold CSV-upload surface does not exist yet.

## Scope notes

- Secret view-token guest order route stays ungated (order-confirmation access); phone/display/external tracking lookups are gated.
- Configured SMTP/R2 keep working for existing data; config/test/write surfaces are gated so a downgrade cannot strand mail or files.
- Marketing capture stays public record-only; attribution UI/API are gated.
- Legacy licences (no `catalogue_v2`) grandfather pre-existing surfaces via `defaultOpen`; catalogue_v2 licences are explicit per key, aliases included.
- `migration` (protocol SPEC §2.2): locked in ALL plans/packages, never implied included; unlock = per-subscription entitlement or anytime override (mandatory reason + expiry). Checked server-side at session creation, target claim, and cutover; locked mid-transfer → in-flight job finishes, no new session. Super Admin only.

| Key | Group | Kind | Legacy defaultOpen | Backend | Admin | Storefront | POS |
|---|---|---|---|---|---|---|---|
| `storefront` | A | main | false | ✓ | ✓ | — | — |
| `storefront_order_tracking` | B | micro | true | ✓ | — | ✓ | — |
| `storefront_flying_cart` | B | micro | true | — | — | ✓ | — |
| `storefront_reviews` | B | micro | true | ✓ | — | — | — |
| `storefront_wishlist` | B | micro | false | — | — | ✓ | — |
| `storefront_referral` | B | micro | false | ✓ | — | ✓ | — |
| `offline_conversion` | C | main | false | ✓ | — | — | — |
| `pwa_setup` | C | micro | true | — | — | ✓ | — |
| `seo_suite` | C | micro | true | — | — | ✓ | — |
| `integration_ga4` | D | micro | false | ✓ | ✓ | — | — |
| `integration_tiktok` | D | micro | true | ✓ | ✓ | — | — |
| `integration_meta` | D | micro | true | ✓ | ✓ | — | — |
| `integration_google_ads` | D | micro | false | ✓ | ✓ | — | — |
| `integration_clarity` | D | micro | false | ✓ | ✓ | — | — |
| `admin_products` | E | main | false | ✓ | ✓ | — | — |
| `admin_orders` | E | main | false | ✓ | ✓ | — | — |
| `admin_customers` | E | main | false | ✓ | ✓ | — | — |
| `admin_brands` | E | main | false | ✓ | ✓ | — | — |
| `admin_settings` | E | main | false | ✓ | ✓ | — | — |
| `admin_media` | E | main | false | ✓ | ✓ | — | — |
| `admin_media_folders` | E | micro | false | ✓ | ✓ | — | — |
| `admin_users` | E | main | false | ✓ | ✓ | — | — |
| `admin_access_presets` | E | main | false | ✓ | ✓ | — | — |
| `admin_coupons` | E | main | false | ✓ | ✓ | — | — |
| `admin_discount_campaigns` | E | micro | true | ✓ | ✓ | — | — |
| `admin_checkout_leads` | E | micro | false | ✓ | — | — | — |
| `admin_staff_users` | E | main | false | ✓ | — | — | — |
| `admin_print` | E | main | true | — | ✓ | — | — |
| `admin_size_charts` | F | main | false | ✓ | ✓ | — | — |
| `admin_combos` | F | main | false | ✓ | ✓ | ✓ | — |
| `admin_import_products` | F | main | false | ✓ | ✓ | — | — |
| `admin_price_tags` | F | main | true | — | ✓ | — | — |
| `admin_product_customization` | F | micro | false | ✓ | ✓ | ✓ | — |
| `admin_reviews` | F | main | false | ✓ | ✓ | — | — |
| `admin_suppliers` | G | main | false | ✓ | ✓ | — | — |
| `admin_purchases` | G | main | false | ✓ | ✓ | — | — |
| `admin_order_import` | G | main | false | ✓ | ✓ | — | — |
| `admin_import` | G | main | true | ✓ | — | — | — |
| `admin_expenses` | H | main | false | ✓ | ✓ | — | — |
| `admin_payments` | H | main | false | ✓ | ✓ | — | — |
| `admin_refunds` | H | main | false | ✓ | ✓ | — | — |
| `admin_accounting` | H | main | false | ✓ | ✓ | — | — |
| `admin_financial_periods` | H | main | true | ✓ | ✓ | — | — |
| `admin_payroll` | I | main | false | ✓ | ✓ | — | — |
| `admin_employees` | I | main | false | ✓ | ✓ | — | — |
| `admin_tasks` | I | main | false | ✓ | ✓ | — | — |
| `admin_hr` | I | main | false | ✓ | ✓ | — | — |
| `admin_hr_careers` | I | micro | false | ✓ | ✓ | ✓ | — |
| `admin_email_campaigns` | J | main | false | ✓ | — | — | — |
| `admin_landing_pages` | J | main | false | ✓ | ✓ | — | — |
| `admin_landing_custom_code` | J | micro | true | ✓ | ✓ | — | — |
| `admin_cms` | J | main | true | ✓ | ✓ | — | — |
| `admin_product_feeds` | J | main | false | ✓ | ✓ | — | — |
| `feed_meta` | J | micro | false | ✓ | — | — | — |
| `feed_google` | J | micro | false | ✓ | — | — | — |
| `feed_tiktok` | J | micro | false | ✓ | — | — | — |
| `marketing_attribution` | J | main | false | ✓ | ✓ | — | — |
| `attribution_meta` | J | micro | true | ✓ | ✓ | — | — |
| `attribution_google` | J | micro | false | ✓ | ✓ | — | — |
| `attribution_tiktok` | J | micro | false | ✓ | ✓ | — | — |
| `admin_unified_inbox` | J | main | false | ✓ | ✓ | — | — |
| `inbox_facebook` | J | micro | false | ✓ | ✓ | — | — |
| `inbox_instagram` | J | micro | false | ✓ | ✓ | — | — |
| `inbox_whatsapp` | J | micro | false | ✓ | ✓ | — | — |
| `inbox_tiktok` | J | micro | false | ✓ | ✓ | — | — |
| `inbox_website_chat` | J | micro | false | ✓ | ✓ | ✓ | — |
| `storefront_live_chat` | J | micro | false | ✓ | — | ✓ | — |
| `admin_cms_pages` | J | main | false | ✓ | ✓ | — | — |
| `admin_referrals` | J | main | false | ✓ | ✓ | — | — |
| `admin_campaigns` | J | main | true | ✓ | ✓ | — | — |
| `admin_inventory` | K | main | false | ✓ | ✓ | — | — |
| `admin_advanced_inventory` | K | micro | false | — | — | — | — |
| `admin_warehouses` | K | main | true | ✓ | ✓ | — | — |
| `admin_inventory_valuation` | K | main | false | ✓ | ✓ | — | — |
| `admin_dispatch` | K | main | true | ✓ | ✓ | — | — |
| `admin_packing` | K | main | false | ✓ | ✓ | — | — |
| `admin_barcode_search` | K | main | false | ✓ | ✓ | — | — |
| `admin_incomplete_orders` | K | main | false | ✓ | ✓ | — | — |
| `admin_global_search` | K | main | false | ✓ | ✓ | — | — |
| `admin_tracking` | K | main | false | ✓ | ✓ | — | — |
| `admin_shipments` | K | main | true | ✓ | ✓ | — | — |
| `courier_steadfast` | L | micro | true | — | ✓ | — | — |
| `courier_pathao` | L | micro | true | — | ✓ | — | — |
| `courier_redx` | L | micro | true | — | ✓ | — | — |
| `courier_carrybee` | L | micro | true | — | ✓ | — | — |
| `admin_courier_settlement` | L | main | false | ✓ | ✓ | — | — |
| `admin_courier` | L | main | true | ✓ | ✓ | — | — |
| `multiple_courier_accounts` | L | micro | false | ✓ | ✓ | — | — |
| `gateway_bkash` | M | micro | true | ✓ | ✓ | — | — |
| `gateway_nagad` | M | micro | true | ✓ | ✓ | — | — |
| `gateway_rocket` | M | micro | true | ✓ | ✓ | — | — |
| `gateway_sslcommerz` | M | micro | true | ✓ | ✓ | — | — |
| `gateway_surjopay` | M | micro | true | ✓ | ✓ | — | — |
| `gateway_aamarpay` | M | micro | true | ✓ | ✓ | — | — |
| `gateway_manual` | M | micro | true | ✓ | ✓ | — | — |
| `gateway_cod` | M | micro | true | ✓ | ✓ | — | — |
| `gateway_piprapay` | M | micro | false | ✓ | ✓ | — | — |
| `admin_notifications` | N | main | false | ✓ | ✓ | — | — |
| `admin_blocking` | N | main | false | ✓ | ✓ | — | — |
| `admin_analytics` | N | main | false | ✓ | ✓ | — | — |
| `admin_activity_logs` | N | main | false | ✓ | ✓ | — | — |
| `admin_help_center` | N | main | false | — | ✓ | — | — |
| `admin_support_enquiries` | N | main | true | ✓ | ✓ | — | — |
| `pos_system` | O | main | true | ✓ | ✓ | — | — |
| `smtp_server` | O | main | true | ✓ | ✓ | — | — |
| `s3_storage` | O | main | true | ✓ | ✓ | — | — |
| `db_backup` | O | main | true | ✓ | ✓ | — | — |
| `migration` | O | main | false | ✓ | ✓ | — | — |
| `custom_domain` | O | main | false | — | — | — | — |
| `mobile_distribution` | O | main | false | ✓ | ✓ | ✓ | — |
| `mobile_distribution_admin` | O | micro | false | ✓ | — | — | — |
| `mobile_distribution_pos` | O | micro | false | ✓ | — | — | — |
| `image_resize_proxy` | O | main | true | ✓ | — | — | — |
| `admin_stores` | P | main | false | ✓ | ✓ | — | — |
| `admin_woocommerce_stores` | P | micro | false | ✓ | ✓ | — | — |
| `admin_shopify_stores` | P | micro | false | ✓ | ✓ | — | — |
| `admin_custom_stores` | P | micro | false | ✓ | ✓ | — | — |
| `two_factor_auth` | Q | main | false | ✓ | ✓ | — | — |
| `email_otp_login` | Q | micro | false | ✓ | ✓ | — | — |
| `phone_otp_login` | Q | micro | false | ✓ | ✓ | — | — |
