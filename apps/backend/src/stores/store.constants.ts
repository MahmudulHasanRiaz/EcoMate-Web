/**
 * Sales Channels / External Stores (Phase 7 WS-A, M2) — shared constants.
 *
 * MT parity (EcoMate `stores/`, 175 files) adapted to single-tenant BYO:
 * no tenant_id, no platform binding, no central relay — the client brings
 * their own WooCommerce / Shopify / Custom store credentials, encrypted
 * at rest, write-only over the API.
 *
 * Kind/status/scope are plain strings validated here (Phase 6 Inbox
 * precedent), not Prisma enums, so a future kind needs no enum migration.
 * NOTE: a Prisma model named `SalesChannel` is impossible here — that
 * name is the legacy Order.salesChannel enum, and SalesChannelV2 +
 * SourcePlatform already carry canonical attribution. The channel ENTITY
 * is therefore `ExternalStore`; orders link via Order.externalStoreId.
 */
export const STORE_KINDS = ['WOOCOMMERCE', 'SHOPIFY', 'CUSTOM'] as const;
export type StoreKind = (typeof STORE_KINDS)[number];

export function isStoreKind(value: unknown): value is StoreKind {
  return typeof value === 'string' && (STORE_KINDS as readonly string[]).includes(value);
}

/** Whole-module licence gate (class-level @RequiresFeature). */
export const STORES_FEATURE = 'admin_stores';

/** Per-kind licence micro, enforced in the service (kind is data). */
export const STORE_KIND_FEATURE: Record<StoreKind, string> = {
  WOOCOMMERCE: 'admin_woocommerce_stores',
  SHOPIFY: 'admin_shopify_stores',
  CUSTOM: 'admin_custom_stores',
};

/** PENDING = created, not yet proven; never fake CONNECTED (MT rule). */
export const STORE_STATUSES = [
  'PENDING',
  'CONNECTED',
  'DISCONNECTED',
  'AUTH_FAILED',
  'ATTENTION_REQUIRED',
] as const;
export type StoreStatus = (typeof STORE_STATUSES)[number];

export const STORE_HEALTH_STATES = [
  'HEALTHY',
  'ATTENTION_REQUIRED',
  'ERROR',
  'DISCONNECTED',
] as const;
export type StoreHealthState = (typeof STORE_HEALTH_STATES)[number];

/** Sync scopes WS-B (Shopify) / WS-C (Woo) adapters implement per kind. */
export const STORE_SYNC_SCOPES = [
  'PRODUCT',
  'STOCK',
  'ORDER_INGEST',
  'ORDER_PUSH',
  'RECONCILE',
  'MAINTENANCE',
] as const;
export type StoreSyncScope = (typeof STORE_SYNC_SCOPES)[number];

export function isStoreSyncScope(value: unknown): value is StoreSyncScope {
  return (
    typeof value === 'string' &&
    (STORE_SYNC_SCOPES as readonly string[]).includes(value)
  );
}

export const STORE_SYNC_RUN_STATUSES = [
  'QUEUED',
  'RUNNING',
  'SUCCESS',
  'PARTIAL',
  'FAILED',
  'CANCELLED',
  'SKIPPED',
] as const;
export type StoreSyncRunStatus = (typeof STORE_SYNC_RUN_STATUSES)[number];

export const STORE_SYNC_TRIGGERS = [
  'MANUAL',
  'SCHEDULED',
  'WEBHOOK',
  'RETRY',
  'SYSTEM',
] as const;
export type StoreSyncTrigger = (typeof STORE_SYNC_TRIGGERS)[number];

/**
 * One queue for the skeleton (MT splits six: product/stock/ingest/push/
 * reconcile/maintenance + import). Split when WS-B/C volume proves it;
 * job NAME carries the scope (`sync:product` …) so the split is a
 * routing change, not a payload change.
 */
export const STORE_SYNC_QUEUE = 'store-sync';
export const storeSyncJobName = (scope: StoreSyncScope) =>
  `sync:${scope.toLowerCase()}`;

/** Settings-JSON keys (merged server-side, never wholesale-replaced). */
export const STORE_SETTINGS_KEYS = {
  syncScope: 'syncScope',
  syncDirection: 'syncDirection',
  initialSyncPolicy: 'initialSyncPolicy',
} as const;

export const DEFAULT_SYNC_SCOPE = { products: true, orders: true, stock: true };
export const DEFAULT_SYNC_DIRECTION = {
  products: 'push',
  orders: 'pull',
  stock: 'push',
};

/** Normalise a store domain/URL for identity + uniqueness (MT store-identity). */
export function normaliseStoreDomain(raw?: string | null): string | null {
  if (!raw) return null;
  let value = raw.trim().toLowerCase();
  if (!value) return null;
  value = value.replace(/^https?:\/\//, '');
  value = value.split('/')[0].split('?')[0].split('#')[0];
  value = value.replace(/^www\./, '').replace(/:\d+$/, '').replace(/\.$/, '');
  return value || null;
}
