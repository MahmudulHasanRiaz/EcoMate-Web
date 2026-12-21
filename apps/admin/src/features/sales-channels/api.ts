import { apiClient } from '@/lib/api-client'

/**
 * Sales Channels (Phase 7 WS-D) — ST admin client for external stores.
 *
 * Contract aligned to the WS-A backend (integrator reconciliation):
 * permissions view/manage/sync_stores, sync scopes PRODUCT /
 * ORDER_INGEST, sync-center under /stores/sync/*.
 *   GET/POST        /stores                      list / create (BYO creds)
 *   GET/PATCH/DELETE /stores/:id                 detail / update / disconnect
 *   POST            /stores/:id/test-connection  { credentials? }
 *   POST            /stores/:id/credentials      { credentials } (rotate)
 *   POST            /stores/:id/reconnect        { credentials }
 *   POST            /stores/:id/sync             { scope }
 *   POST            /stores/sync-all             { scope }
 *   GET             /stores/:id/products         assignment + sync state
 *   PUT             /stores/:id/products/:productId/availability { available }
 *   GET             /stores/:id/import-catalog   remote catalog preview
 *   POST            /stores/:id/import           StartImportBody
 *   GET             /stores/sync/runs[/:id/items] sync logs
 *   GET             /stores/sync/issues, POST …/issues/:id/{resolve,ignore}
 *   GET             /stores/sync/attempts, POST …/attempts/:id/{retry,ignore}
 *   GET             /stores/oauth/capabilities   { shopify?: boolean,
 *                     woocommerce?: boolean } — one-click connect is
 *                     config-gated on this: absent/error = hidden, the
 *                     BYO credential form below always works (no central
 *                     EcoMate app/relay in single-tenant, Boss Q-C6).
 * Secrets are write-only: no read returns them, forms never prefill them.
 */

export type StoreKind = 'NATIVE' | 'WOOCOMMERCE' | 'SHOPIFY' | 'CUSTOM'
export type ExternalKind = Exclude<StoreKind, 'NATIVE'>
export type StoreStatus =
  | 'PENDING' | 'CONNECTED' | 'DISCONNECTED' | 'AUTH_FAILED' | 'ATTENTION_REQUIRED'

export interface StoreResponse {
  id: string
  kind: StoreKind
  name: string
  domainNormalised?: string | null
  providerStoreId?: string | null
  status: StoreStatus | string
  healthState?: string | null
  autoSyncEnabled: boolean
  settings?: Record<string, unknown> | null
  pluginVersion?: string | null
  capabilities?: Record<string, unknown> | null
  lastSyncAt?: string | null
  lastHealthCheckAt?: string | null
  lastError?: string | null
  createdAt: string
  updatedAt: string
  ordersToday?: number
  productsCount?: number
  openIssues?: number
  configured?: boolean
  hasCredentials?: boolean
  credentialKeys?: string[]
}

export interface TestConnectionResponse {
  reachable: boolean
  authenticated: boolean
  permissionsOk: boolean
  mediaReachable?: boolean
  webhooksOk?: boolean
  providerStoreId?: string
  existingStoreConflict?: { storeId: string; storeName: string }
  plugin?: { installed: boolean; version?: string }
  capabilities?: Record<string, unknown> | null
}

export interface SyncScope { products: boolean; orders: boolean; stock: boolean }
export const DEFAULT_SYNC_SCOPE: SyncScope = { products: true, orders: true, stock: true }

export interface StoreProductRow {
  id: string
  name: string
  sku: string | null
  status: string
  isActive: boolean
  basePrice: string | number
  salePrice: string | number | null
  syncState: 'synced' | 'failed' | 'pending' | string
  reason?: string
  assigned: boolean
  mapped: boolean
}

export interface SyncRunResponse {
  id: string
  scope: string
  status: string
  triggerType?: string
  storeId?: string | null
  storeName?: string
  createdCount: number
  updatedCount: number
  skippedCount: number
  failedCount: number
  totalCount: number
  startedAt: string
  finishedAt?: string | null
}
export interface SyncRunItemResponse {
  id: string
  objectType: string
  externalObjectId?: string | null
  status: string
  reason?: string | null
}
export interface SyncIssueResponse {
  id: string
  storeId: string
  storeName?: string
  code: string
  objectType: string
  objectKey: string
  message: string
  status: string
  occurrences: number
  firstSeenAt: string
  lastSeenAt: string
}
export interface SyncAttemptResponse {
  id: string
  storeId?: string | null
  storeName?: string
  objectType: string
  objectKey: string
  attemptNo: number
  status: string
  errorMessage?: string | null
  nextRetryAt?: string | null
  createdAt: string
}

export interface RemoteCatalogProduct {
  remoteId: string
  name: string
  sku?: string | null
  type?: string
  status?: string
  regularPrice?: number | string | null
  stockQuantity?: number | null
  imageUrl?: string | null
  variantCount?: number
  match?: { productId: string; productName?: string; kind?: string } | null
  alreadyLinked?: boolean
  linkedProductName?: string | null
  skipped?: boolean
  unsupportedType?: boolean
}
export interface ImportCatalogResponse {
  data: RemoteCatalogProduct[]
  meta: { total: number | null; page: number; perPage: number; totalPages: number }
}
export interface ImportDecision {
  remoteId: string
  action: 'create' | 'link' | 'skip'
  productId?: string
  note?: string
}
export interface StartImportBody {
  decisions: ImportDecision[]
  publishMode: 'draft' | 'active'
  categoryMode: 'with_categories' | 'assign_one' | 'none'
  categoryId?: string
  stockTick: boolean
  skipImages: boolean
  idempotencyKey: string
}

// ─── Providers / licence / permissions ──────────────────────────────────────

/** Each provider is its own licence micro (Phase 0 catalogue, group P). */
export const PROVIDERS = [
  { kind: 'SHOPIFY', label: 'Shopify', feature: 'admin_shopify_stores' },
  { kind: 'WOOCOMMERCE', label: 'WooCommerce', feature: 'admin_woocommerce_stores' },
  { kind: 'CUSTOM', label: 'Custom (Bridge v1)', feature: 'admin_custom_stores' },
] as const satisfies ReadonlyArray<{ kind: ExternalKind; label: string; feature: string }>

export const STORES_FEATURE = 'admin_stores'
/** Internal EcoMate storefront (catalogue main key `storefront`). */
export const INTERNAL_STOREFRONT_FEATURE = 'storefront'
/** POS terminal + showrooms (backend pos controllers gate on this). */
export const POS_FEATURE = 'pos_system'
/** Messaging = Unified Inbox add-on. */
export const MESSAGING_FEATURE = 'admin_unified_inbox'

export interface ChannelVisibility {
  overview: boolean
  /** Website surface: internal storefront OR external integration. */
  website: boolean
  internalWebsite: boolean
  externalWebsites: boolean
  messaging: boolean
  phoneCall: boolean
  pos: boolean
}

/**
 * Channel-wise entitlement (MT parity, Boss rule): never a whole-menu
 * gate. Overview + Phone Call ungated; Website shows when either side
 * is licensed (rows/actions inside follow their own side); POS and
 * Messaging follow only their own entitlement, unaffected by
 * admin_stores. `has` must already fold in licence-loaded state
 * (unknown licence = treat as licensed, no flash-hide).
 */
export function channelVisibility(has: (feature: string) => boolean): ChannelVisibility {
  const internalWebsite = has(INTERNAL_STOREFRONT_FEATURE)
  const externalWebsites = has(STORES_FEATURE)
  return {
    overview: true,
    website: internalWebsite || externalWebsites,
    internalWebsite,
    externalWebsites,
    messaging: has(MESSAGING_FEATURE),
    phoneCall: true,
    pos: has(POS_FEATURE),
  }
}
export function providerLabel(kind: string): string {
  return PROVIDERS.find((p) => p.kind === kind)?.label ?? kind
}
export function providerFeature(kind: string): string | null {
  return PROVIDERS.find((p) => p.kind === kind)?.feature ?? null
}

/**
 * Locked-card copy (Boss rule): the internal Website channel is never
 * locked for internal-storefront holders — only ADDING external
 * websites (custom/any platform) is licence-locked. The copy must say
 * external-only, never that Sales Channels/Website as a whole is locked.
 */
export function lockedCardCopy(feature: string, kind?: string): { title: string; body: string } {
  if (kind) {
    return {
      title: `${providerLabel(kind)} is not in your licence`,
      body: 'Upgrade your licence to connect and sync this external store.',
    }
  }
  if (feature === STORES_FEATURE) {
    return {
      title: 'External websites are not in your licence',
      body: 'Your internal Website channel stays open above. Upgrade to add and sync external websites (Shopify, WooCommerce or Custom).',
    }
  }
  return {
    title: 'Not in your licence',
    body: 'Upgrade your licence to use this channel.',
  }
}

/**
 * Permission keys (WS-A catalogue module `stores`, feature admin_stores):
 * view_stores reads, manage_stores connect/credentials/assign/import,
 * sync_stores triggers sync. Admins/superadmin bypass by role.
 */
export const SALES_CHANNEL_PERMISSIONS = [
  'view_stores', 'manage_stores', 'sync_stores',
] as const
const WRITE_PERMISSIONS = ['manage_stores', 'sync_stores']

export interface SalesChannelAccessUser {
  role?: string | null
  permissions?: string[] | null
}
function hasKey(user: SalesChannelAccessUser | null | undefined, keys: string[]): boolean {
  if (!user) return false
  if (user.role === 'admin' || user.role === 'superadmin') return true
  const perms = user.permissions ?? []
  return perms.includes('*') || keys.some((k) => perms.includes(k))
}
export const canViewSalesChannels = (u: SalesChannelAccessUser | null | undefined) =>
  hasKey(u, [...SALES_CHANNEL_PERMISSIONS])
export const canManageSalesChannels = (u: SalesChannelAccessUser | null | undefined) =>
  hasKey(u, WRITE_PERMISSIONS)

// ─── Pure helpers ───────────────────────────────────────────────────────────

/** List endpoints may return a bare array or { data: [...] } — accept both. */
export function unwrapList<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[]
  const obj = raw as { data?: unknown; stores?: unknown } | null
  if (Array.isArray(obj?.data)) return obj.data as T[]
  if (Array.isArray(obj?.stores)) return obj.stores as T[]
  return []
}

export function isProblemStore(s: StoreResponse): boolean {
  return s.status !== 'CONNECTED' || s.healthState === 'ERROR'
    || s.healthState === 'ATTENTION_REQUIRED' || !s.autoSyncEnabled
    || (s.openIssues ?? 0) > 0
}

export function storeStatusLabel(s: StoreResponse): string {
  if (s.status === 'PENDING') return 'Pending setup'
  if (s.status === 'DISCONNECTED') return 'Disconnected'
  if (s.status === 'AUTH_FAILED') return 'Authentication failed'
  if (s.status !== 'CONNECTED') return 'Needs attention'
  if (!s.autoSyncEnabled) return 'Sync off'
  if (s.healthState === 'ERROR') return 'Sync error'
  if ((s.openIssues ?? 0) > 0 || s.healthState === 'ATTENTION_REQUIRED') return 'Needs attention'
  return 'Connected'
}
export function storeStatusVariant(s: StoreResponse): 'success' | 'warning' | 'danger' | 'outline' {
  const label = storeStatusLabel(s)
  if (label === 'Connected') return 'success'
  if (label === 'Disconnected' || label === 'Authentication failed' || label === 'Sync error') return 'danger'
  return 'warning'
}

/** Domain/URL validation per provider (MT connect-dialog rules). */
export function isValidStoreDomain(kind: ExternalKind, domain: string): boolean {
  const d = domain.trim()
  if (!d) return false
  if (kind === 'SHOPIFY') {
    return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i
      .test(d.replace(/^https?:\/\//, '').replace(/\/$/, ''))
  }
  return /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(d)
}

/** BYO credential payloads — exact MT shapes, secrets trimmed, never logged. */
export function buildCredentials(
  kind: ExternalKind, domain: string, key: string, secret: string,
): Record<string, string> {
  const d = domain.trim()
  if (kind === 'SHOPIFY') return { shop: d, clientId: key.trim(), clientSecret: secret.trim() }
  if (kind === 'CUSTOM') return { baseUrl: d, bridgeKey: key.trim(), webhookSecret: secret.trim() }
  return { baseUrl: d, consumerKey: key.trim(), consumerSecret: secret.trim() }
}

export function apiErrorMessage(e: unknown, fallback: string): string {
  const message = (e as { response?: { data?: { message?: unknown } } })?.response?.data?.message
  if (typeof message === 'string' && message.trim()) return message
  if (Array.isArray(message) && message.length) return message.join('; ')
  return fallback
}

export function fmtDateTime(value: string | null | undefined): string {
  if (!value) return 'Never'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString()
}

/** Default import decision: linked/skipped stay out, matched link, rest create. */
export function defaultImportAction(p: RemoteCatalogProduct): ImportDecision['action'] {
  if (p.alreadyLinked || p.skipped || p.unsupportedType) return 'skip'
  return p.match?.productId ? 'link' : 'create'
}

// ─── API client ─────────────────────────────────────────────────────────────

export const salesChannelsApi = {
  list: () => apiClient.get('/stores').then((r) => unwrapList<StoreResponse>(r.data)),
  detail: (id: string) => apiClient.get<StoreResponse>(`/stores/${id}`).then((r) => r.data),
  create: (payload: {
    kind: ExternalKind; name: string; domain?: string
    credentials?: Record<string, string>
  }) => apiClient.post<StoreResponse>('/stores', payload).then((r) => r.data),
  update: (id: string, payload: {
    name?: string; autoSyncEnabled?: boolean
    syncScope?: Partial<SyncScope>; initialSyncPolicy?: 'adopt_existing'
  }) => apiClient.patch<StoreResponse>(`/stores/${id}`, payload).then((r) => r.data),
  disconnect: (id: string) =>
    apiClient.delete<StoreResponse>(`/stores/${id}`).then((r) => r.data),
  testConnection: (id: string, credentials?: Record<string, string>) =>
    apiClient.post<TestConnectionResponse>(`/stores/${id}/test-connection`, { credentials })
      .then((r) => r.data),
  rotateCredentials: (id: string, credentials: Record<string, string>) =>
    apiClient.post(`/stores/${id}/credentials`, { credentials }).then((r) => r.data),
  reconnect: (id: string, credentials: Record<string, string>) =>
    apiClient.post<StoreResponse>(`/stores/${id}/reconnect`, { credentials }).then((r) => r.data),
  /** Config-gated one-click: any failure means "not configured" → hidden. */
  oauthCapabilities: () =>
    apiClient.get<{ shopify?: boolean; woocommerce?: boolean }>('/stores/oauth/capabilities')
      .then((r) => r.data)
      .catch(() => ({} as { shopify?: boolean; woocommerce?: boolean })),
  oauthAuthorize: (provider: 'shopify' | 'woocommerce', params: Record<string, string>) =>
    apiClient.get<{ authorizeUrl: string }>(`/stores/oauth/${provider}/authorize`, { params })
      .then((r) => r.data),
  syncStore: (id: string, scope: 'PRODUCT' | 'ORDER_INGEST') =>
    apiClient.post<{ runId: string }>(`/stores/${id}/sync`, { scope }).then((r) => r.data),
  syncAll: (scope: 'PRODUCT' | 'ORDER_INGEST') =>
    apiClient.post('/stores/sync-all', { scope }).then((r) => r.data),
  storeProducts: (id: string, params: {
    syncState?: string; search?: string; page?: number; perPage?: number
  }) => apiClient.get<{
    data: StoreProductRow[]
    counts: { synced: number; failed: number; pending: number }
    meta: { page: number; perPage: number; total: number; totalPages: number }
  }>(`/stores/${id}/products`, { params }).then((r) => r.data),
  setAvailability: (productId: string, storeId: string, available: boolean) =>
    apiClient.put(`/stores/${storeId}/products/${productId}/availability`, { available })
      .then((r) => r.data),
  ensureWebhooks: (id: string) =>
    apiClient.post(`/stores/${id}/ensure-webhooks`, {}).then((r) => r.data),
  syncProduct: (id: string, productId: string) =>
    apiClient.post(`/stores/${id}/sync-product`, { productId }).then((r) => r.data),
  importCatalog: (id: string, params: { page?: number; pageSize?: number; search?: string }) =>
    apiClient.get<ImportCatalogResponse>(`/stores/${id}/import-catalog`, { params })
      .then((r) => r.data),
  startImport: (id: string, body: StartImportBody) =>
    apiClient.post<{ runId: string }>(`/stores/${id}/import`, body).then((r) => r.data),
  runs: (params?: Record<string, string>) =>
    apiClient.get('/stores/sync/runs', { params }).then((r) => unwrapList<SyncRunResponse>(r.data)),
  runItems: (runId: string) =>
    apiClient.get(`/stores/sync/runs/${runId}/items`)
      .then((r) => unwrapList<SyncRunItemResponse>(r.data)),
  issues: (params?: Record<string, string>) =>
    apiClient.get('/stores/sync/issues', { params }).then((r) => unwrapList<SyncIssueResponse>(r.data)),
  resolveIssue: (id: string) => apiClient.post(`/stores/sync/issues/${id}/resolve`, {}).then((r) => r.data),
  ignoreIssue: (id: string) => apiClient.post(`/stores/sync/issues/${id}/ignore`, {}).then((r) => r.data),
  attempts: (params?: Record<string, string>) =>
    apiClient.get('/stores/sync/attempts', { params }).then((r) => unwrapList<SyncAttemptResponse>(r.data)),
  retryAttempt: (id: string) => apiClient.post(`/stores/sync/attempts/${id}/retry`, {}).then((r) => r.data),
  ignoreAttempt: (id: string) => apiClient.post(`/stores/sync/attempts/${id}/ignore`, {}).then((r) => r.data),
}
