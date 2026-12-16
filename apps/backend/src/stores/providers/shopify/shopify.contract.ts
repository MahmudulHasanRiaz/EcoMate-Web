/**
 * Phase 7 WS-B — Shopify BYO adapter contract (EcoMate-Web, single-tenant).
 *
 * BYO principle (Boss Q-C, 2026-12-16): the CLIENT's own Shopify store +
 * the CLIENT's own custom app. No EcoMate-owned Partner app, no central
 * relay, no env fallback. Credentials live ONLY in the WS-A
 * ExternalStore credential store (AES-256-GCM, write-only API).
 *
 * Auth reality (MT EcoMate main shopify.provider.ts, verified 2026-11-14;
 * re-checked 2026-12-16): since 2026-01-01 new custom apps are created in
 * the Shopify Dev Dashboard and show NO static Admin API token — the
 * server exchanges {clientId, clientSecret} via the Client Credentials
 * Grant for a 24h token (app + store must share one Dev Dashboard org).
 * Legacy admin-created custom apps (pre-2026) keep working with their
 * static `shpat_…` token, so this adapter supports BOTH; MT rejects the
 * legacy token, ST accepts it because a self-hosted client may legitimately
 * still hold one. Client-credentials wins when both are configured.
 *
 * WS-A (backend core) seams: this adapter never writes EcoMate orders or
 * products directly. It talks to core through the two ports below
 * (order sink + mapping/idempotency store), bound per-store by the
 * integrator wrapper (shopify-store.adapter.ts).
 */

/** Pinned Admin API version — must match the app version's Webhooks API
 *  version in the client's Dev Dashboard (MT pin, latest stable 2026-10,
 *  supported ~12 months; re-pin quarterly). */
export const SHOPIFY_API_VERSION = '2026-10';
export const SHOPIFY_FEATURE = 'admin_shopify_stores';
export const SHOPIFY_WEBHOOK_PATH = '/api/sales-channels/shopify/webhook';
export const SHOPIFY_WEBHOOK_TOPICS = [
  'orders/create',
  'orders/updated',
  'orders/delete',
  'products/update',
] as const;
/** REST products/variants ceiling (deprecated endpoints, MT parity). */
export const SHOPIFY_REST_VARIANT_LIMIT = 100;
export const SHOPIFY_REST_OPTION_LIMIT = 3;
/** Ingest marker tag (MT parity): order already lives in EcoMate. */
export const SHOPIFY_INGEST_TAG = 'EcoMate';

/** The 16 EcoMate order statuses (seed.ts order; Refunded is payment-only). */
export const ECOMATE_ORDER_STATUSES = [
  'Pending',
  'Payment Pending',
  'Payment Verifying',
  'Hold',
  'Recall',
  'No Response',
  'Confirmed',
  'Packed',
  'Packing Hold',
  'Shipping',
  'Delivered',
  'Partial',
  'Return Pending',
  'Returned',
  'Damaged',
  'Cancelled',
] as const;
export type EcoMateOrderStatus = (typeof ECOMATE_ORDER_STATUSES)[number];

export type ShopifyAuthMode = 'client_credentials' | 'legacy_token';

export interface ShopifyConfig {
  enabled: boolean;
  /** Normalised `*.myshopify.com` host, no scheme/path. */
  shopDomain: string | null;
  clientId: string | null;
  clientSecret: string | null;
  /** Legacy static Admin API token (`shpat_…`), pre-2026 custom apps. */
  accessToken: string | null;
  /** Webhook HMAC secret; defaults to clientSecret (Shopify signs with
   *  the app secret). Legacy apps: the "API secret key" from admin. */
  webhookSecret: string | null;
  /** Optional inventory location override; null = first location. */
  locationId: string | null;
  /** Public base for webhook registration; null = PUBLIC_API_BASE_URL. */
  callbackBaseUrl: string | null;
  sync: { products: boolean; stock: boolean; orders: boolean };
  /** exact = push real qty; capped = MT P13 quantized projection. */
  stockMode: 'exact' | 'capped';
  stockCap: number;
}

export type ShopifyErrorKind =
  | 'not_configured'
  | 'auth' // permanent until credentials/scopes fixed
  | 'rate_limited' // retryable after wait
  | 'retryable' // 5xx / network, retryable for idempotent calls
  | 'permanent'; // 4xx validation etc — never blind-retry

export class ShopifyError extends Error {
  constructor(
    message: string,
    readonly kind: ShopifyErrorKind,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ShopifyError';
  }
}

export interface NormalizedShopifyOrderItem {
  sku: string;
  name: string;
  quantity: number;
  price: number;
  shopifyProductId: string | null;
  shopifyVariantId: string | null;
}

export interface NormalizedShopifyOrder {
  /** Shopify numeric order id as string — the external identity. */
  externalId: string;
  /** Shopify order name, e.g. `#1042` — customer-facing Shopify number. */
  shopifyOrderName: string | null;
  externalTotal: number;
  currency: string;
  createdAt: Date | null;
  updatedAt: Date | null;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  customerNote: string | null;
  shippingAddress: Record<string, unknown>;
  billingAddress: Record<string, unknown>;
  shippingTotal: number | null;
  discountTotal: number | null;
  items: NormalizedShopifyOrderItem[];
  /** Raw Shopify signals, kept for the status/payment mappers + audit. */
  financialStatus: string | null;
  fulfillmentStatus: string | null;
  cancelledAt: string | null;
  tags: string[];
  /** EcoMate number already written back (dual-number), if present. */
  ecomateOrderNumber: string | null;
}

export interface ShopifyProductInput {
  /** EcoMate product id (mapping key). */
  productId: string;
  title: string;
  descriptionHtml?: string | null;
  vendor?: string | null;
  productType?: string | null;
  tags?: string[];
  status?: 'active' | 'draft';
  images?: { src: string }[];
  variants: {
    /** EcoMate variant id or SKU — mapping key within the product. */
    key: string;
    sku: string;
    price: number;
    compareAtPrice?: number | null;
    barcode?: string | null;
    weightKg?: number | null;
    /** Option name → value, e.g. { Size: 'L' }. Max 3 options. */
    options?: Record<string, string>;
    /** Sellable qty; pushed only when stock sync is on. */
    quantity?: number | null;
  }[];
}

/** WS-A core port: receives normalized orders (webhook + pull share it,
 *  so both funnels dedupe on externalId in ONE place). */
export const SHOPIFY_ORDER_SINK = 'SHOPIFY_ORDER_SINK';
export interface ShopifyOrderSink {
  ingest(
    order: NormalizedShopifyOrder,
    meta: { source: 'webhook' | 'pull'; topic?: string; deliveryId?: string },
  ): Promise<{ created: boolean; ecomateOrderNumber?: string | null }>;
}

/** WS-A core port: durable mappings + delivery dedupe. Backed by the
 *  schema fragment in REPORT.md (SalesChannel* tables) at integration. */
export const SHOPIFY_MAPPING_STORE = 'SHOPIFY_MAPPING_STORE';
export interface ShopifyMappingStore {
  /** true = first time this delivery id is seen (process it). */
  claimDelivery(deliveryId: string): Promise<boolean>;
  getProductRef(productId: string): Promise<string | null>;
  saveProductRef(productId: string, shopifyProductId: string): Promise<void>;
  getVariantRef(productId: string, variantKey: string): Promise<string | null>;
  saveVariantRef(
    productId: string,
    variantKey: string,
    shopifyVariantId: string,
  ): Promise<void>;
}
