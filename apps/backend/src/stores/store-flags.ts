/**
 * Store runtime flags — MT `stores/store-flags.ts` port (BR-25 double
 * gate): the LICENCE decides whether the feature exists; these env flags
 * are an operator kill-switch, not a second setup step.
 *
 * Enablement flags default ON — only an explicit 'false' disables, so a
 * licensed install works out of the box and a typo can never silently
 * kill sync. The scheduler is the one exception: it is opt-in
 * (STORE_SYNC_SCHEDULER_ENABLED=true) until WS-B/C adapters are proven,
 * so Phase 7 core can land with zero background traffic.
 * Pure functions over an explicit env record (unit-testable, no DB).
 */
export const STORE_RUNTIME_FLAGS = [
  'THIRD_PARTY_STORES_ENABLED',
  'store_sync_enabled',
  'store_product_sync_enabled',
  'store_order_sync_enabled',
  'store_stock_sync_enabled',
  'store_reconcile_enabled',
] as const;
export type StoreRuntimeFlag = (typeof STORE_RUNTIME_FLAGS)[number];

export function isFlagOn(
  env: Record<string, string | undefined>,
  flag: StoreRuntimeFlag,
): boolean {
  return env[flag] !== 'false';
}

/** Master kill-switch: no store work of any kind runs when off. */
export function storesEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    isFlagOn(env, 'THIRD_PARTY_STORES_ENABLED') &&
    isFlagOn(env, 'store_sync_enabled')
  );
}

export function scopeEnabled(
  scope: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!storesEnabled(env)) return false;
  switch (scope) {
    case 'PRODUCT':
      return isFlagOn(env, 'store_product_sync_enabled');
    case 'STOCK':
      return isFlagOn(env, 'store_stock_sync_enabled');
    case 'ORDER_INGEST':
    case 'ORDER_PUSH':
      return isFlagOn(env, 'store_order_sync_enabled');
    case 'RECONCILE':
      return isFlagOn(env, 'store_reconcile_enabled');
    default:
      return true; // MAINTENANCE follows the master switch only
  }
}

/** Opt-in periodic reconcile scheduler (default OFF, see header). */
export function storeSyncSchedulerEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return storesEnabled(env) && env['STORE_SYNC_SCHEDULER_ENABLED'] === 'true';
}

export function storeSyncSchedulerIntervalMs(
  env: Record<string, string | undefined> = process.env,
): number {
  const n = Number(env['STORE_SYNC_SCHEDULER_INTERVAL_MS'] ?? 3_600_000);
  return Number.isFinite(n) && n >= 60_000 ? Math.floor(n) : 3_600_000;
}
