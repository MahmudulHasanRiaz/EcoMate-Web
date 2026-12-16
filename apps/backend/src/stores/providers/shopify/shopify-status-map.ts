/**
 * Shopify ⇄ EcoMate status mapping (Phase 7 WS-B).
 *
 * Shopify has NO custom order statuses (Boss, 2025-12-15): the EcoMate
 * status travels as the searchable tag `ecomate-status:<slug>` +
 * metafield `ecomate.status` (MT writeOrderNumber parity). Only two
 * EcoMate statuses have a native Shopify action:
 *   Delivered → create fulfillment (FulfillmentOrder flow)
 *   Cancelled → POST orders/{id}/cancel.json
 * Everything else is tag-only — never a fabricated native state.
 * Returned/Damaged are tag-only on purpose: refund is payment-only and
 * goods-back is EcoMate truth; Shopify cancel/refund must not fire.
 *
 * Inbound is a SUGGESTION for WS-A core, which owns transition guards:
 * a Shopify update must never regress an EcoMate order (e.g. an
 * orders/updated echo after Packed must not bounce it to Pending), and
 * Shopify "fulfilled" means shipped, NOT delivered — Delivered stays
 * courier/EcoMate-owned, so fulfilled maps to Shipping, never Delivered.
 */
import type { EcoMateOrderStatus, NormalizedShopifyOrder } from './shopify.contract';

export function statusSlug(status: string): string {
  return status.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

export type ShopifyOutboundAction = 'tag_only' | 'fulfill' | 'cancel';

export function outboundAction(status: EcoMateOrderStatus): ShopifyOutboundAction {
  if (status === 'Delivered') return 'fulfill';
  if (status === 'Cancelled') return 'cancel';
  return 'tag_only';
}

export type EcoMatePaymentStatus =
  | 'PAID'
  | 'PARTIAL_PAID'
  | 'PAYMENT_PENDING'
  | 'REFUNDED'
  | 'PARTIAL_REFUNDED'
  | 'CANCELLED';

/** Shopify financial_status → EcoMate payment status (MT parity).
 *  Unknown → null (keep EcoMate default, never guess). COD orders are
 *  `pending` in Shopify by design and stay PAYMENT_PENDING. */
export function mapPaymentStatus(
  financialStatus: string | null | undefined,
): EcoMatePaymentStatus | null {
  switch ((financialStatus ?? '').trim().toLowerCase()) {
    case 'paid':
      return 'PAID';
    case 'partially_paid':
      return 'PARTIAL_PAID';
    case 'partially_refunded':
      return 'PARTIAL_REFUNDED';
    case 'pending':
    case 'authorized':
      return 'PAYMENT_PENDING';
    case 'refunded':
      return 'REFUNDED';
    case 'voided':
      return 'CANCELLED';
    default:
      return null;
  }
}

export interface InboundStatusSuggestion {
  /** null = no status change suggested (keep current EcoMate status). */
  status: EcoMateOrderStatus | null;
  paymentStatus: EcoMatePaymentStatus | null;
  reason: string;
}

/**
 * Suggest an EcoMate status for a Shopify order.
 * `isNew` = first ingest; updates only suggest terminal/forward moves
 * (Cancelled, Shipping) — core still applies its transition guard.
 */
export function suggestInboundStatus(
  order: Pick<
    NormalizedShopifyOrder,
    'financialStatus' | 'fulfillmentStatus' | 'cancelledAt'
  >,
  isNew: boolean,
): InboundStatusSuggestion {
  const paymentStatus = mapPaymentStatus(order.financialStatus);
  if (order.cancelledAt) {
    return { status: 'Cancelled', paymentStatus, reason: 'shopify cancelled_at set' };
  }
  const fulfillment = (order.fulfillmentStatus ?? '').trim().toLowerCase();
  if (fulfillment === 'fulfilled' || fulfillment === 'partial') {
    return {
      status: 'Shipping',
      paymentStatus,
      reason: `shopify fulfillment_status=${fulfillment} (shipped, not delivered)`,
    };
  }
  if (!isNew) {
    return { status: null, paymentStatus, reason: 'update echo — no regression' };
  }
  // New unfulfilled order. Paid-up-front lands Confirmed-ready as Pending
  // like every other channel; staff confirmation flow owns Confirmed.
  // Unpaid (COD) also Pending — Payment Pending is a payment state here,
  // carried by paymentStatus, not forced onto the order status.
  return { status: 'Pending', paymentStatus, reason: 'new shopify order' };
}
