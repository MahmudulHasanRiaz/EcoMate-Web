/**
 * WooCommerce webhook verification + sync planning — Phase 7 WS-C.
 *
 * Woo signs deliveries: `X-WC-Webhook-Signature` = base64
 * HMAC-SHA256(raw body, webhook secret). Verify over the EXACT raw
 * bytes, constant-time, fail closed when no secret is configured.
 * Integrator MUST add the delivery path to
 * `courier-manager/webhook-raw-body.ts:isWebhookRawBodyPath`
 * (`/api/sales-channels/woocommerce/webhook`) or the parsed body
 * will not verify — see REPORT.md integrator checklist.
 *
 * Idempotency: every order ingest keys on
 * `woo:order:{siteHost}:{externalId}` (Order.idempotencyKey is
 * already unique in ST schema); webhook deliveries dedupe on
 * `X-WC-Webhook-Delivery-ID`; re-pull overlaps the cursor and
 * re-applies the same decision harmlessly (forward-only mapping).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { WooSettings } from './woo-settings';
import { isWooConfigured } from './woo-settings';

export interface WooWebhookVerification {
  valid: boolean;
  reason?: 'not-configured' | 'missing-signature' | 'bad-signature' | 'ping';
  topic?: string;
  deliveryId?: string;
  /** Dedupe key for the delivery log; null when no delivery id sent. */
  dedupeKey: string | null;
}

function header(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const v = headers[name] ?? headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

export function signWooDelivery(secret: string, rawBody: Buffer): string {
  return createHmac('sha256', secret).update(rawBody).digest('base64');
}

export function verifyWooWebhook(
  settings: WooSettings,
  headers: Record<string, string | string[] | undefined>,
  rawBody: Buffer,
): WooWebhookVerification {
  if (!isWooConfigured(settings) || !settings.webhookSecret) {
    return { valid: false, reason: 'not-configured', dedupeKey: null };
  }
  // Woo sends an unsigned form ping (`webhook_id=…`) when a webhook is
  // created/activated. Ack it, ingest nothing.
  const topic = header(headers, 'x-wc-webhook-topic');
  if (!topic && rawBody.toString('utf8').startsWith('webhook_id=')) {
    return { valid: true, reason: 'ping', dedupeKey: null };
  }
  const signature = header(headers, 'x-wc-webhook-signature');
  if (!signature) {
    return { valid: false, reason: 'missing-signature', topic, dedupeKey: null };
  }
  const expected = Buffer.from(signWooDelivery(settings.webhookSecret, rawBody));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { valid: false, reason: 'bad-signature', topic, dedupeKey: null };
  }
  const deliveryId = header(headers, 'x-wc-webhook-delivery-id');
  return {
    valid: true,
    topic,
    deliveryId,
    dedupeKey: deliveryId ? `woo:delivery:${deliveryId}` : null,
  };
}

/**
 * Order-pull cursor: start from last successful sync minus the
 * overlap window. Overlap + idempotency key + forward-only mapping
 * make a crashed/duplicated pull a no-op, never a duplicate order.
 */
export function wooPullSince(
  lastSyncAt: Date | null,
  overlapMinutes: number,
  now: Date = new Date(),
): Date {
  if (!lastSyncAt) return new Date(now.getTime() - 30 * 24 * 3600_000);
  return new Date(lastSyncAt.getTime() - overlapMinutes * 60_000);
}

/**
 * Dual-number tracking resolution (Boss 2026-12-15): a customer
 * tracks with phone + (Woo order number OR EcoMate displayId).
 * Returns which number matched so the UI can echo it back; the
 * phone check itself stays in the existing tracking service.
 */
export function resolveTrackingNumber(
  input: string,
  order: { displayId: string; wooExternalNumber: string | null },
): 'ecomate' | 'woocommerce' | null {
  const needle = (input ?? '').trim().replace(/^#/, '');
  if (!needle) return null;
  if (needle === order.displayId) return 'ecomate';
  if (order.wooExternalNumber && needle === order.wooExternalNumber)
    return 'woocommerce';
  return null;
}
