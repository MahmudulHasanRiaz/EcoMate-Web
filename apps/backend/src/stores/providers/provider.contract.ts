/**
 * Provider adapter contract — the seam WS-B (Shopify) and WS-C
 * (WooCommerce / Custom bridge) implement. WS-A core never imports a
 * concrete adapter: adapters register into STORE_PROVIDER_ADAPTERS
 * (multi-provider) and core resolves by store kind.
 *
 * Config-gated graceful rule: a kind with NO registered adapter, or a
 * store with NO credentials, is a normal unconfigured state — reads
 * report `configured: false`, test-connection answers
 * `adapter_not_configured`, and sync runs close SKIPPED with a log
 * line. Nothing throws, nothing fakes CONNECTED.
 */
import type { StoreKind, StoreSyncScope } from '../store.constants';

export interface StoreRecord {
  id: string;
  kind: string;
  name: string;
  domainNormalised: string | null;
  providerStoreId: string | null;
  status: string;
  settings: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface TestConnectionResult {
  ok: boolean;
  /** Provider-side identity when proven (shop id / site URL / bridge id). */
  providerStoreId?: string;
  pluginVersion?: string;
  capabilities?: Record<string, unknown>;
  /** Machine-readable failure: auth_failed | unreachable | … */
  errorCode?: string;
  message?: string;
}

export interface SyncCounts {
  total?: number;
  succeeded?: number;
  skipped?: number;
  failed?: number;
}

export interface StoreSyncContext {
  store: StoreRecord;
  scope: StoreSyncScope;
  runId: string;
  /** Single-product sync (sync-product endpoint); absent = all assigned. */
  productId?: string;
  /** Single external order ingest (webhook fast path). */
  externalOrderId?: string;
  /** Decrypted BYO credentials — adapter use only, never log/return. */
  credentials: Record<string, unknown>;
  /** Append a StoreSyncLog line for this run (secrets auto-redacted by caller duty). */
  log: (
    level: 'debug' | 'info' | 'warn' | 'error',
    message: string,
    detail?: Record<string, unknown>,
  ) => Promise<void>;
}

export interface StoreProviderAdapter {
  readonly kind: StoreKind;
  /** Probe BYO credentials against the provider. Must not persist. */
  testConnection(input: {
    store: StoreRecord;
    credentials: Record<string, unknown>;
  }): Promise<TestConnectionResult>;
  /**
   * Run one sync scope. Throwing marks the run FAILED (BullMQ retries
   * per queue policy); returning counts with failed>0 marks PARTIAL.
   * Adapters own mapping tables (product/order) — core owns the run
   * row, logs, status transitions and lastSyncAt/lastError.
   */
  sync(ctx: StoreSyncContext): Promise<SyncCounts>;
  /** Register/heal provider webhooks pointing at this store. Optional. */
  ensureWebhooks?(input: {
    store: StoreRecord;
    credentials: Record<string, unknown>;
  }): Promise<Record<string, unknown>>;
  /** Remote catalog preview for the import tab. Optional. */
  importCatalog?(input: {
    store: StoreRecord;
    credentials: Record<string, unknown>;
    page: number;
    pageSize: number;
    search?: string;
  }): Promise<{ items: RemoteCatalogItem[]; total: number | null }>;
}

export interface RemoteCatalogItem {
  remoteId: string;
  name: string;
  sku?: string | null;
  type?: string;
  status?: string;
  regularPrice?: number | null;
  salePrice?: number | null;
  stockQuantity?: number | null;
  imageUrl?: string | null;
  variantCount?: number;
  unsupportedType?: boolean;
  description?: string | null;
  images?: string[];
}

/** Multi-provider token: WS-B/C add `{ provide: STORE_PROVIDER_ADAPTERS, useClass, multi: true }`. */
export const STORE_PROVIDER_ADAPTERS = 'STORE_PROVIDER_ADAPTERS';
