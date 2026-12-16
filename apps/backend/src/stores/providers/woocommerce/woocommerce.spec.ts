/**
 * Phase 7 WS-C WooCommerce adapter — mocked tests, no live Woo.
 */
import { describe, expect, it } from '@jest/globals';
import {
  WOO_SETTINGS_DEFAULTS,
  isWooConfigured,
  mergeWooSettings,
  normalizeSiteUrl,
  wooSettingsView,
  type WooSettings,
} from './woo-settings';
import {
  mapStatusToWoo,
  mapWooOrderStatus,
  normalizeWooOrder,
  normalizeWooProduct,
  wooStockPayload,
} from './woo-mapping';
import { WooClient, type WooFetch } from './woo-client';
import {
  resolveTrackingNumber,
  signWooDelivery,
  verifyWooWebhook,
  wooPullSince,
} from './woo-webhook';

const configured: WooSettings = {
  ...WOO_SETTINGS_DEFAULTS,
  enabled: true,
  siteUrl: 'https://shop.example.com',
  consumerKey: 'ck_test',
  consumerSecret: 'cs_test',
  webhookSecret: 'whsec_test',
};

describe('settings spec (BYO, masked, merge-save, SSRF)', () => {
  it('normalizes site URL and strips pasted REST suffix', () => {
    expect(normalizeSiteUrl('https://shop.example.com/wp-json/wc/v3/')).toEqual({
      ok: true,
      siteUrl: 'https://shop.example.com',
    });
    expect(normalizeSiteUrl('https://example.com/shop/')).toEqual({
      ok: true,
      siteUrl: 'https://example.com/shop',
    });
  });
  it('rejects http, credentials and private hosts', () => {
    expect(normalizeSiteUrl('http://shop.example.com').ok).toBe(false);
    expect(normalizeSiteUrl('https://u:p@shop.example.com').ok).toBe(false);
    expect(normalizeSiteUrl('https://169.254.169.254').ok).toBe(false);
    expect(normalizeSiteUrl('https://192.168.1.10').ok).toBe(false);
  });
  it('view never exposes secrets; merge keeps/clears correctly', () => {
    const view = wooSettingsView(configured);
    expect(view.hasConsumerSecret).toBe(true);
    expect(JSON.stringify(view)).not.toContain('cs_test');
    expect(view.configured).toBe(true);

    const kept = mergeWooSettings(configured, { consumerSecret: '' });
    expect(kept.ok && kept.settings.consumerSecret).toBe('cs_test');
    const cleared = mergeWooSettings(configured, { consumerSecret: null });
    expect(cleared.ok && cleared.settings.consumerSecret).toBe('');
    expect(cleared.ok && isWooConfigured(cleared.settings)).toBe(false);
  });
  it('auto-generates webhook secret on first save', () => {
    const r = mergeWooSettings(WOO_SETTINGS_DEFAULTS, {
      siteUrl: 'https://shop.example.com',
    });
    expect(r.ok && r.settings.webhookSecret.length).toBeGreaterThan(32);
  });
});

describe('status mapping (refund payment-only, never overwrite Returned)', () => {
  const noRefund = { refundedTotal: 0, orderTotal: 1000 };
  it('core table', () => {
    expect(mapWooOrderStatus('pending', null, noRefund).targetStatus).toBe('Pending');
    expect(mapWooOrderStatus('processing', 'Pending', noRefund)).toMatchObject({
      targetStatus: 'Confirmed',
      paymentStatus: 'PAID',
    });
    expect(mapWooOrderStatus('on-hold', 'Pending', noRefund).targetStatus).toBe('Hold');
    expect(mapWooOrderStatus('completed', 'Shipping', noRefund).targetStatus).toBe('Delivered');
    expect(mapWooOrderStatus('cancelled', 'Confirmed', noRefund).targetStatus).toBe('Cancelled');
  });
  it('refunded NEVER overwrites Returned (or any physical status)', () => {
    for (const current of ['Returned', 'Delivered', 'Shipping', 'Partial', 'Pending']) {
      const d = mapWooOrderStatus('refunded', current, {
        refundedTotal: 1000,
        orderTotal: 1000,
      });
      expect(d.targetStatus).toBeNull();
      expect(d.paymentStatus).toBe('REFUNDED');
    }
  });
  it('partial refund is payment-only even when status is processing', () => {
    const d = mapWooOrderStatus('processing', 'Returned', {
      refundedTotal: 200,
      orderTotal: 1000,
    });
    expect(d).toMatchObject({ targetStatus: null, paymentStatus: 'PARTIAL_REFUNDED' });
  });
  it('no backwards move, protected hold, unknown status flagged', () => {
    expect(mapWooOrderStatus('pending', 'Confirmed', noRefund).targetStatus).toBeNull();
    const held = mapWooOrderStatus('cancelled', 'Shipping', noRefund);
    expect(held.targetStatus).toBeNull();
    expect(held.needsReview).toBe(true);
    const unknown = mapWooOrderStatus('wc-custom-status', 'Pending', noRefund);
    expect(unknown).toMatchObject({ targetStatus: null, needsReview: true });
  });
  it('push targets exclude Returned/refund', () => {
    expect(mapStatusToWoo('Returned')).toBeNull();
    expect(mapStatusToWoo('Delivered')).toBe('completed');
    expect(mapStatusToWoo('Cancelled')).toBe('cancelled');
  });
});

describe('normalization + dual-number tracking', () => {
  it('order: idempotency key, refund total, meta read-back', () => {
    const o = normalizeWooOrder(
      {
        id: 123,
        number: '123',
        status: 'processing',
        total: '1000.00',
        refunds: [{ total: '-200.00' }],
        billing: { phone: '01700000000', first_name: 'A' },
        line_items: [{ product_id: 9, sku: 'SKU-9', quantity: 2, total: '800' }],
        meta_data: [{ key: '_ecomate_order_number', value: 'EM-1001' }],
      },
      'shop.example.com',
    );
    expect(o.idempotencyKey).toBe('woo:order:shop.example.com:123');
    expect(o.refundedTotal).toBe(200);
    expect(o.ecomateOrderNumber).toBe('EM-1001');
    expect(
      resolveTrackingNumber('#123', { displayId: 'EM-1001', wooExternalNumber: '123' }),
    ).toBe('woocommerce');
    expect(
      resolveTrackingNumber('EM-1001', { displayId: 'EM-1001', wooExternalNumber: '123' }),
    ).toBe('ecomate');
  });
  it('product: grouped unsupported, sku fallback, stock band payloads', () => {
    expect(normalizeWooProduct({ id: 1, type: 'grouped' }).supported).toBe(false);
    expect(normalizeWooProduct({ id: 2, type: 'simple', sku: '' }).sku).toBe('woo-2');
    expect(wooStockPayload(50, 5)).toEqual({ manage_stock: false, stock_status: 'instock' });
    expect(wooStockPayload(3, 5)).toEqual({
      manage_stock: true,
      stock_quantity: 3,
      stock_status: 'instock',
    });
    expect(wooStockPayload(0, 5)).toEqual({
      manage_stock: true,
      stock_quantity: 0,
      stock_status: 'outofstock',
    });
  });
  it('pull cursor overlaps for idempotent re-pull', () => {
    const since = wooPullSince(new Date('2026-12-16T10:00:00Z'), 5);
    expect(since.toISOString()).toBe('2026-12-16T09:55:00.000Z');
  });
});

describe('webhook verify (fail closed, raw-body HMAC)', () => {
  const body = Buffer.from(JSON.stringify({ id: 123, status: 'processing' }));
  it('accepts valid signature, rejects bad/missing/unconfigured', () => {
    const sig = signWooDelivery('whsec_test', body);
    expect(
      verifyWooWebhook(
        configured,
        { 'x-wc-webhook-signature': sig, 'x-wc-webhook-topic': 'order.updated', 'x-wc-webhook-delivery-id': 'd1' },
        body,
      ),
    ).toMatchObject({ valid: true, dedupeKey: 'woo:delivery:d1' });
    expect(
      verifyWooWebhook(configured, { 'x-wc-webhook-signature': 'bad' }, body).valid,
    ).toBe(false);
    expect(verifyWooWebhook(configured, {}, body).reason).toBe('missing-signature');
    expect(
      verifyWooWebhook(WOO_SETTINGS_DEFAULTS, { 'x-wc-webhook-signature': sig }, body).reason,
    ).toBe('not-configured');
  });
  it('acks Woo creation ping without ingesting', () => {
    expect(verifyWooWebhook(configured, {}, Buffer.from('webhook_id=7'))).toMatchObject({
      valid: true,
      reason: 'ping',
    });
  });
});

describe('client (mocked fetch)', () => {
  function mockFetch(handler: (url: string, init: any) => any) {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchFn: WooFetch = async (url, init) => {
      calls.push({ url, init });
      const r = handler(url, init);
      return {
        ok: r.status >= 200 && r.status < 300,
        status: r.status,
        headers: { get: (n: string) => r.headers?.[n] ?? null },
        json: async () => r.body,
      };
    };
    return { calls, fetchFn };
  }

  it('sends Basic auth to /wp-json/wc/v3 and classifies auth errors', async () => {
    const { calls, fetchFn } = mockFetch(() => ({ status: 401, body: { code: 'x' } }));
    const client = new WooClient(configured, fetchFn);
    const probe = await client.testConnection();
    expect(probe.authenticated).toBe(false);
    expect(calls[0].url).toBe('https://shop.example.com/wp-json/wc/v3/system_status');
    expect(calls[0].init.headers.Authorization).toBe(
      `Basic ${Buffer.from('ck_test:cs_test').toString('base64')}`,
    );
    expect(probe.error).not.toContain('cs_test');
  });

  it('ensureWebhooks is idempotent and never touches foreign hooks', async () => {
    const delivery = 'https://demo.example.com/api/sales-channels/woocommerce/webhook';
    const existing = [
      { id: 1, topic: 'order.created', delivery_url: delivery, status: 'active' },
      { id: 2, topic: 'order.updated', delivery_url: 'https://other-plugin.example/hook', status: 'active' },
    ];
    const { calls, fetchFn } = mockFetch((url, init) =>
      init.method === 'GET' ? { status: 200, body: existing } : { status: 201, body: {} },
    );
    const client = new WooClient(configured, fetchFn);
    const result = await client.ensureWebhooks(delivery);
    expect(result.skipped).toEqual(['order.created']);
    expect(result.created).toEqual(['order.updated', 'order.deleted', 'product.updated']);
    // Foreign hook id=2 never deleted.
    expect(calls.some((c) => c.init.method === 'DELETE')).toBe(false);
  });

  it('writeOrderNumber writes dual-number meta', async () => {
    const { calls, fetchFn } = mockFetch(() => ({ status: 200, body: {} }));
    await new WooClient(configured, fetchFn).writeOrderNumber('123', 'EM-1001');
    expect(JSON.parse(calls[0].init.body)).toEqual({
      meta_data: [{ key: '_ecomate_order_number', value: 'EM-1001' }],
    });
  });
});
