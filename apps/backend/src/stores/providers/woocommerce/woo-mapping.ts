/**
 * WooCommerce pure mapping — Phase 7 WS-C.
 *
 * Adapted from MT EcoMate `stores/orders/normalize-order.ts` +
 * `stores/sync/normalize-product.ts` + `stores/providers/
 * woocommerce.provider.ts` (main b2ebc593), re-targeted at ST's
 * 16 canonical order statuses (orders/order-transitions.ts) and
 * PaymentStatus enum. Pure functions only — no I/O, unit-tested.
 *
 * BINDING RULE (Boss 2026-12-15): a Woo refund is PAYMENT-ONLY.
 * `refunded` / partial refunds move `paymentStatus` to
 * REFUNDED / PARTIAL_REFUNDED and NEVER touch the physical order
 * status — in particular they never overwrite `Returned` (or
 * Damaged / Partial / Return Pending). Physical returns are staff /
 * courier workflow in EcoMate, never inferred from Woo money state.
 */
import { WOO_ECOMATE_ORDER_META_KEY } from './woo-settings';

/* ── Order status mapping ─────────────────────────────────────────── */

export type WooPaymentTarget =
  | 'PAYMENT_PENDING'
  | 'PAID'
  | 'PARTIAL_REFUNDED'
  | 'REFUNDED'
  | 'FAILED'
  | 'CANCELLED'
  | null; // null = no payment signal, keep current

export interface WooStatusDecision {
  /** ST canonical status name to move to, or null = do not move. */
  targetStatus: string | null;
  paymentStatus: WooPaymentTarget;
  /** Why — surfaced in sync log / office notes, never silent. */
  reason: string;
  /** True when a human must look (unknown/custom status, blocked move). */
  needsReview: boolean;
}

/** Statuses a Woo sync must never overwrite (physical lifecycle truth). */
export const WOO_PROTECTED_STATUSES = new Set([
  'Shipping',
  'Delivered',
  'Partial',
  'Return Pending',
  'Returned',
  'Damaged',
]);

/** Forward-only rank for the pre-dispatch journey (no backwards moves). */
const RANK: Record<string, number> = {
  Pending: 0,
  'Payment Pending': 0,
  'Payment Verifying': 1,
  Recall: 0,
  'No Response': 0,
  Hold: 1,
  Confirmed: 2,
  Packed: 3,
  'Packing Hold': 3,
  Shipping: 4,
  Delivered: 5,
  Partial: 5,
  'Return Pending': 6,
  Returned: 7,
  Damaged: 7,
  Cancelled: 7,
};

/**
 * Woo status → ST decision.
 * Woo core: pending, processing, on-hold, completed, cancelled,
 * refunded, failed (+ trash/checkout-draft never synced).
 * Custom statuses (plugins) → no-op + needsReview, never guessed.
 */
export function mapWooOrderStatus(
  wooStatus: string,
  currentStatus: string | null,
  refund: { refundedTotal: number; orderTotal: number },
): WooStatusDecision {
  const status = (wooStatus ?? '').trim().toLowerCase();
  const current = currentStatus ?? 'Pending';

  // Refund first, payment-only, regardless of physical status.
  if (status === 'refunded' || refund.refundedTotal > 0) {
    const full =
      status === 'refunded' ||
      (refund.orderTotal > 0 && refund.refundedTotal >= refund.orderTotal);
    return {
      targetStatus: null,
      paymentStatus: full ? 'REFUNDED' : 'PARTIAL_REFUNDED',
      reason: full
        ? 'Woo refund (full) — payment only, physical status untouched'
        : 'Woo partial refund — payment only, physical status untouched',
      needsReview: false,
    };
  }

  const table: Record<
    string,
    { target: string; payment: WooPaymentTarget; reason: string }
  > = {
    pending: {
      target: 'Pending',
      payment: 'PAYMENT_PENDING',
      reason: 'Woo pending (awaiting payment)',
    },
    'on-hold': {
      target: 'Hold',
      payment: null,
      reason: 'Woo on-hold',
    },
    processing: {
      target: 'Confirmed',
      payment: 'PAID',
      reason: 'Woo processing (payment received, preparing)',
    },
    completed: {
      target: 'Delivered',
      payment: 'PAID',
      reason: 'Woo completed (fulfilled)',
    },
    cancelled: {
      target: 'Cancelled',
      payment: 'CANCELLED',
      reason: 'Woo cancelled',
    },
    failed: {
      target: 'Cancelled',
      payment: 'FAILED',
      reason: 'Woo payment failed',
    },
  };

  const row = table[status];
  if (!row) {
    return {
      targetStatus: null,
      paymentStatus: null,
      reason: `Unknown/custom Woo status "${status}" — not guessed`,
      needsReview: true,
    };
  }

  // Protected physical statuses: only a completed→Delivered arrival
  // from Shipping is a legal forward move; everything else is held.
  if (WOO_PROTECTED_STATUSES.has(current)) {
    if (current === 'Shipping' && row.target === 'Delivered') {
      return { targetStatus: 'Delivered', paymentStatus: row.payment, reason: row.reason, needsReview: false };
    }
    return {
      targetStatus: null,
      paymentStatus: row.payment,
      reason: `Woo ${status} held: order already ${current} (protected)`,
      needsReview: row.target === 'Cancelled',
    };
  }
  if (current === 'Cancelled' && row.target !== 'Cancelled') {
    return {
      targetStatus: null,
      paymentStatus: row.payment,
      reason: `Woo ${status} held: order already Cancelled in EcoMate`,
      needsReview: true,
    };
  }
  // Forward-only: never drag Confirmed/Packed back to Pending/Hold.
  if ((RANK[row.target] ?? 0) < (RANK[current] ?? 0)) {
    return {
      targetStatus: null,
      paymentStatus: row.payment,
      reason: `Woo ${status} is behind EcoMate ${current} — no backwards move`,
      needsReview: false,
    };
  }
  return { targetStatus: row.target, paymentStatus: row.payment, reason: row.reason, needsReview: false };
}

/** ST → Woo push targets (only these three, MT-proven; never refund/return). */
export function mapStatusToWoo(
  stStatus: string,
): 'cancelled' | 'completed' | 'on-hold' | null {
  switch (stStatus) {
    case 'Cancelled':
      return 'cancelled';
    case 'Delivered':
      return 'completed';
    case 'Hold':
      return 'on-hold';
    default:
      return null; // Returned/Partial/etc. are never pushed as a Woo status
  }
}

/* ── Order normalization (allowlist; secrets structurally excluded) ── */

export interface NormalizedWooOrder {
  externalId: string;
  /** Woo order number as shown to the customer (may differ from id). */
  externalNumber: string;
  externalStatus: string;
  currency: string;
  total: number;
  shippingTotal: number;
  discountTotal: number;
  refundedTotal: number;
  dateCreated: string | null;
  dateModified: string | null;
  customer: {
    name: string;
    phone: string;
    email: string;
    city: string;
    state: string;
    postcode: string;
    country: string;
    address: string;
  };
  lines: Array<{
    externalProductId: string;
    externalVariationId: string | null;
    sku: string;
    name: string;
    quantity: number;
    total: number;
  }>;
  paymentMethod: string;
  /** EcoMate displayId already written back to Woo meta, if any. */
  ecomateOrderNumber: string | null;
  /** Idempotency identity: one EcoMate order per Woo order, forever. */
  idempotencyKey: string;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown): string =>
  typeof v === 'string' ? v : v == null ? '' : String(v);

export function normalizeWooOrder(
  raw: Record<string, any>,
  siteHost: string,
): NormalizedWooOrder {
  const externalId = str(raw.id);
  const billing = raw.billing ?? {};
  const shipping = raw.shipping ?? {};
  const meta = Array.isArray(raw.meta_data) ? raw.meta_data : [];
  const ecomateMeta = meta.find(
    (m: any) => m?.key === WOO_ECOMATE_ORDER_META_KEY,
  );
  const refunds = Array.isArray(raw.refunds) ? raw.refunds : [];
  return {
    externalId,
    externalNumber: str(raw.number || raw.id),
    externalStatus: str(raw.status || 'pending'),
    currency: str(raw.currency || 'BDT'),
    total: num(raw.total),
    shippingTotal: num(raw.shipping_total),
    discountTotal: num(raw.discount_total),
    // Woo refund totals are negative strings.
    refundedTotal: refunds.reduce(
      (sum: number, r: any) => sum + Math.abs(num(r?.total)),
      0,
    ),
    dateCreated: raw.date_created_gmt ?? raw.date_created ?? null,
    dateModified: raw.date_modified_gmt ?? raw.date_modified ?? null,
    customer: {
      name: [shipping.first_name || billing.first_name, shipping.last_name || billing.last_name]
        .filter(Boolean)
        .join(' ')
        .trim(),
      phone: str(billing.phone),
      email: str(billing.email),
      city: str(shipping.city || billing.city),
      state: str(shipping.state || billing.state),
      postcode: str(shipping.postcode || billing.postcode),
      country: str(shipping.country || billing.country || 'BD'),
      address: [shipping.address_1 || billing.address_1, shipping.address_2 || billing.address_2]
        .filter(Boolean)
        .join(', '),
    },
    lines: (Array.isArray(raw.line_items) ? raw.line_items : []).map(
      (li: any) => ({
        externalProductId: str(li.product_id),
        externalVariationId: li.variation_id ? str(li.variation_id) : null,
        sku: str(li.sku),
        name: str(li.name),
        quantity: Math.max(0, Math.floor(num(li.quantity))),
        total: num(li.total),
      }),
    ),
    paymentMethod: str(raw.payment_method_title || raw.payment_method),
    ecomateOrderNumber: ecomateMeta ? str(ecomateMeta.value) || null : null,
    idempotencyKey: `woo:order:${siteHost}:${externalId}`,
  };
}

/* ── Product normalization ────────────────────────────────────────── */

export const WOO_UNSUPPORTED_TYPES = new Set(['grouped', 'external']);

export interface NormalizedWooProduct {
  externalId: string;
  supported: boolean;
  unsupportedReason: string | null;
  name: string;
  slug: string;
  sku: string;
  skuGenerated: boolean;
  status: 'publish' | 'draft' | string;
  regularPrice: number;
  salePrice: number | null;
  manageStock: boolean;
  stockQuantity: number | null;
  stockStatus: string;
  imageSrcs: string[];
  categoryNames: string[];
  variationIds: string[];
  dateModified: string | null;
}

export function normalizeWooProduct(
  raw: Record<string, any>,
): NormalizedWooProduct {
  const externalId = str(raw.id);
  const type = str(raw.type || 'simple');
  const sku = str(raw.sku).trim();
  return {
    externalId,
    supported: !WOO_UNSUPPORTED_TYPES.has(type),
    unsupportedReason: WOO_UNSUPPORTED_TYPES.has(type)
      ? `Woo product type "${type}" is not synced in v1`
      : null,
    name: str(raw.name) || `woo-${externalId}`,
    slug: str(raw.slug),
    sku: sku || `woo-${externalId}`,
    skuGenerated: !sku,
    status: str(raw.status || 'draft'),
    regularPrice: num(raw.regular_price || raw.price),
    salePrice: raw.sale_price ? num(raw.sale_price) : null,
    manageStock: raw.manage_stock === true,
    stockQuantity:
      raw.stock_quantity == null ? null : Math.floor(num(raw.stock_quantity)),
    stockStatus: str(raw.stock_status || 'instock'),
    imageSrcs: (Array.isArray(raw.images) ? raw.images : [])
      .map((i: any) => str(i?.src))
      .filter(Boolean)
      .slice(0, 10),
    categoryNames: (Array.isArray(raw.categories) ? raw.categories : [])
      .map((c: any) => str(c?.name))
      .filter(Boolean),
    variationIds: (Array.isArray(raw.variations) ? raw.variations : []).map(
      (v: any) => str(v?.id ?? v),
    ),
    dateModified: raw.date_modified_gmt ?? raw.date_modified ?? null,
  };
}

/**
 * Stock publish payload — MT P13 band, verbatim semantics.
 * >threshold: untick management + instock, NEVER send quantity
 * (Woo re-derives stock_status from quantity while managed, so a
 * status-only write on a managed-0 product is overwritten on save).
 * 1..threshold: exact quantity, management armed.
 * 0: outofstock, management left armed so restock re-arms counting.
 */
export function wooStockPayload(
  quantity: number,
  threshold: number,
): Record<string, unknown> {
  const qty = Math.max(0, Math.floor(quantity));
  if (qty > threshold) {
    return { manage_stock: false, stock_status: 'instock' };
  }
  return {
    manage_stock: true,
    stock_quantity: qty,
    stock_status: qty > 0 ? 'instock' : 'outofstock',
  };
}
