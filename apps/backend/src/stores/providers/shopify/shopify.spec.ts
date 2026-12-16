/**
 * Mocked-HTTP tests (Phase 7 WS-B): token exchange + cache, 429 backoff,
 * HMAC verify, status mapping, product adopt-by-SKU, stock aggregate,
 * dual-number write-back no-op, pull pagination, webhook dedupe.
 */
import { createHmac } from 'crypto';
import { ShopifyAdapterService, normalizeShopifyOrder } from './shopify-adapter.service';
import { ShopifyClientService, backoffMs, parseRetryAfterMs } from './shopify-client.service';
import { normalizeShopDomain, shopifyConfigFromStore } from './shopify-config';
import { mapPaymentStatus, outboundAction, suggestInboundStatus } from './shopify-status-map';
import type { ShopifyConfig } from './shopify.contract';

const CONFIG: ShopifyConfig = {
  enabled: true,
  shopDomain: 'mystore.myshopify.com',
  clientId: 'cid',
  clientSecret: 'csecret',
  accessToken: null,
  webhookSecret: null,
  locationId: null,
  callbackBaseUrl: 'https://shop.example.com',
  sync: { products: true, stock: true, orders: true },
  stockMode: 'exact',
  stockCap: 5,
};

function fakeSettings(config: ShopifyConfig = CONFIG) {
  return config;
}

type Handler = (url: string, init: any) => { status?: number; body?: any; headers?: Record<string, string> };

function mockFetch(handler: Handler) {
  const calls: { url: string; init: any }[] = [];
  const fn = async (url: any, init: any = {}) => {
    calls.push({ url: String(url), init });
    const r = handler(String(url), init);
    return {
      ok: (r.status ?? 200) < 300,
      status: r.status ?? 200,
      headers: new Headers(r.headers ?? {}),
      text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {})),
    } as Response;
  };
  return { fn: fn as any, calls };
}

function makeClient(handler: Handler, config = CONFIG) {
  const client = new ShopifyClientService(fakeSettings(config));
  const mock = mockFetch((url, init) => {
    if (url.includes('/admin/oauth/access_token')) {
      return { body: { access_token: 'tok-1', expires_in: 86399, scope: 'read_orders' } };
    }
    return handler(url, init);
  });
  client.fetchFn = mock.fn;
  client.sleepFn = async () => {};
  return { client, calls: mock.calls };
}

describe('shop domain + status mapping', () => {
  it('normalizes shop domains and rejects custom domains', () => {
    expect(normalizeShopDomain('mystore')).toBe('mystore.myshopify.com');
    expect(normalizeShopDomain('https://MyStore.myshopify.com/admin')).toBe('mystore.myshopify.com');
    expect(() => normalizeShopDomain('shop.example.com')).toThrow(/myshopify/);
  });

  it('maps payment + inbound/outbound statuses', () => {
    expect(mapPaymentStatus('paid')).toBe('PAID');
    expect(mapPaymentStatus('pending')).toBe('PAYMENT_PENDING');
    expect(mapPaymentStatus('weird')).toBeNull();
    expect(outboundAction('Delivered')).toBe('fulfill');
    expect(outboundAction('Cancelled')).toBe('cancel');
    expect(outboundAction('Returned')).toBe('tag_only');
    const base = { financialStatus: 'pending', fulfillmentStatus: null, cancelledAt: null };
    expect(suggestInboundStatus(base, true).status).toBe('Pending');
    expect(suggestInboundStatus(base, false).status).toBeNull();
    expect(
      suggestInboundStatus({ ...base, fulfillmentStatus: 'fulfilled' }, false).status,
    ).toBe('Shipping'); // fulfilled ≠ delivered
    expect(
      suggestInboundStatus({ ...base, cancelledAt: '2026-12-16T00:00:00Z' }, false).status,
    ).toBe('Cancelled');
  });

  it('parses Retry-After and caps backoff', () => {
    expect(parseRetryAfterMs('2')).toBe(2000);
    expect(backoffMs(10, '600')).toBeLessThanOrEqual(30_000);
  });
});

describe('client auth + rate limits', () => {
  it('exchanges client credentials once and caches the token', async () => {
    const { client, calls } = makeClient(() => ({ body: { shop: { name: 'My Store' } } }));
    await client.rest('GET', '/shop.json');
    await client.rest('GET', '/shop.json');
    expect(calls.filter((c) => c.url.includes('access_token'))).toHaveLength(1);
    expect(calls[1].init.headers['X-Shopify-Access-Token']).toBe('tok-1');
  });

  it('uses legacy shpat token without exchange', async () => {
    const { client, calls } = makeClient(
      () => ({ body: { shop: {} } }),
      { ...CONFIG, clientId: null, clientSecret: null, accessToken: 'shpat_legacy' },
    );
    await client.rest('GET', '/shop.json');
    expect(calls).toHaveLength(1);
    expect(calls[0].init.headers['X-Shopify-Access-Token']).toBe('shpat_legacy');
  });

  it('retries 429 with Retry-After then succeeds', async () => {
    let n = 0;
    const { client } = makeClient(() => {
      n += 1;
      return n === 1
        ? { status: 429, body: { errors: 'Exceeded' }, headers: { 'retry-after': '1' } }
        : { body: { ok: true } };
    });
    await expect(client.rest('GET', '/orders.json')).resolves.toEqual({ ok: true });
    expect(n).toBe(2);
  });

  it('does not blind-retry a POST create on 500', async () => {
    let n = 0;
    const { client } = makeClient(() => {
      n += 1;
      return { status: 500, body: 'boom' };
    });
    await expect(client.rest('POST', '/products.json', {})).rejects.toMatchObject({
      kind: 'retryable',
    });
    expect(n).toBe(1);
  });

  it('org mismatch on token exchange is a loud auth error', async () => {
    const client = new ShopifyClientService(fakeSettings());
    client.fetchFn = mockFetch(() => ({
      status: 400,
      body: { error: 'shop_not_permitted' },
    })).fn;
    await expect(client.accessToken()).rejects.toThrow(/same Shopify Dev Dashboard organization/);
  });
});

describe('webhook HMAC', () => {
  const adapter = () =>
    new ShopifyAdapterService(
      new ShopifyClientService(fakeSettings()),
      fakeSettings(),
    );
  const body = JSON.stringify({ id: 123, name: '#1001' });
  const sign = (secret: string) => createHmac('sha256', secret).update(body).digest('base64');

  it('accepts a correctly signed delivery (secret = clientSecret)', async () => {
    const r = await adapter().verifyWebhook(
      {
        'x-shopify-hmac-sha256': sign('csecret'),
        'x-shopify-webhook-id': 'd1',
        'x-shopify-topic': 'orders/create',
        'x-shopify-shop-domain': 'mystore.myshopify.com',
      },
      Buffer.from(body),
    );
    expect(r).toMatchObject({ valid: true, deliveryId: 'd1', topic: 'orders/create' });
  });

  it('rejects bad signature, wrong shop, and missing secret config', async () => {
    const bad = await adapter().verifyWebhook(
      { 'x-shopify-hmac-sha256': sign('wrong'), 'x-shopify-webhook-id': 'd2' },
      body,
    );
    expect(bad.valid).toBe(false);
    const wrongShop = await adapter().verifyWebhook(
      {
        'x-shopify-hmac-sha256': sign('csecret'),
        'x-shopify-webhook-id': 'd3',
        'x-shopify-shop-domain': 'other.myshopify.com',
      },
      body,
    );
    expect(wrongShop.reason).toBe('shop-mismatch');
    const unconfigured = new ShopifyAdapterService(
      new ShopifyClientService(fakeSettings()),
      fakeSettings({ ...CONFIG, clientSecret: null, webhookSecret: null }),
    );
    expect(
      (await unconfigured.verifyWebhook({ 'x-shopify-hmac-sha256': 'x' }, body)).reason,
    ).toBe('no-secret-configured');
  });
});

describe('normalize + write-back + stock', () => {
  it('normalizes a Shopify order incl. dual-number tag', () => {
    const o = normalizeShopifyOrder({
      id: 555,
      name: '#1042',
      total_price: '1250.00',
      currency: 'BDT',
      financial_status: 'pending',
      tags: 'EcoMate, ecomate-order:EM-9001, vip',
      shipping_address: { first_name: 'A', last_name: 'B', phone: '01700000000' },
      shipping_lines: [{ price: '60.00' }],
      line_items: [{ sku: 'SKU1', title: 'Panjabi', quantity: 2, price: '595.00', product_id: 9, variant_id: 10 }],
    });
    expect(o.externalId).toBe('555');
    expect(o.ecomateOrderNumber).toBe('EM-9001');
    expect(o.shippingTotal).toBe(60);
    expect(o.items[0]).toMatchObject({ sku: 'SKU1', quantity: 2 });
  });

  it('write-back preserves merchant tags and no-ops when already correct', async () => {
    const puts: any[] = [];
    const { client } = makeClient((url, init) => {
      if (init.method === 'PUT') {
        puts.push(JSON.parse(init.body));
        return { body: { order: {} } };
      }
      return { body: { order: { id: 555, tags: 'vip, EcoMate, ecomate-order:EM-1, ecomate-status:pending' } } };
    });
    const adapter = new ShopifyAdapterService(client, fakeSettings());
    const noop = await adapter.writeOrderNumber('555', 'EM-1', 'Pending');
    expect(noop.skipped).toBe(true);
    expect(puts).toHaveLength(0);
    const changed = await adapter.writeOrderNumber('555', 'EM-1', 'Confirmed');
    expect(changed.skipped).toBe(false);
    expect(puts[0].order.tags).toContain('vip');
    expect(puts[0].order.tags).toContain('ecomate-status:confirmed');
    expect(puts[0].order.tags).not.toContain('ecomate-status:pending');
  });

  it('stock set is aggregate-correct across locations', async () => {
    const sets: any[] = [];
    const { client } = makeClient((url, init) => {
      if (url.includes('/locations.json')) return { body: { locations: [{ id: 1, active: true }] } };
      if (url.includes('/inventory_levels.json?')) {
        return {
          body: {
            inventory_levels: [
              { location_id: 1, available: 0 },
              { location_id: 2, available: 3 }, // merchant location
            ],
          },
        };
      }
      if (url.includes('/inventory_levels/set.json')) {
        sets.push(JSON.parse(init.body));
        return { body: {} };
      }
      return { body: {} };
    });
    const adapter = new ShopifyAdapterService(client, fakeSettings());
    await adapter.setStock('10', '99', 5);
    expect(sets[0]).toMatchObject({ location_id: '1', available: 2 }); // 5 total − 3 elsewhere
  });
});

describe('product push + order pull idempotency', () => {
  it('adopts existing product by SKU instead of creating a duplicate', async () => {
    const methods: string[] = [];
    const { client } = makeClient((url, init) => {
      methods.push(`${init.method} ${url.split('/admin/api/')[1]}`);
      if (url.includes('graphql')) {
        return {
          body: {
            data: {
              productVariants: {
                nodes: [{ id: 'gid://shopify/ProductVariant/10', product: { id: 'gid://shopify/Product/9' } }],
              },
            },
          },
        };
      }
      if (url.includes('/products/9.json')) {
        return { body: { product: { id: 9, variants: [{ id: 10, sku: 'SKU1', inventory_item_id: 99 }] } } };
      }
      return { body: {} };
    });
    const saved: Record<string, string> = {};
    const adapter = new ShopifyAdapterService(client, fakeSettings(), undefined, {
      claimDelivery: async () => true,
      getProductRef: async () => null,
      saveProductRef: async (id, ref) => { saved[id] = ref; },
      getVariantRef: async () => null,
      saveVariantRef: async () => {},
    });
    const r = await adapter.pushProduct({
      productId: 'p1',
      title: 'Panjabi',
      variants: [{ key: 'v1', sku: 'SKU1', price: 100 }],
    });
    expect(r.shopifyProductId).toBe('9');
    expect(saved.p1).toBe('9');
    expect(methods.some((m) => m.startsWith('POST') && m.includes('/products.json'))).toBe(false);
  });

  it('pulls orders with cursor pagination and ingests once per order', async () => {
    let page = 0;
    const { client } = makeClient((url) => {
      page += 1;
      if (page === 1) {
        return {
          body: { orders: [{ id: 1, name: '#1', total_price: '10', line_items: [] }] },
          headers: { link: '<https://x/orders.json?page_info=abc>; rel="next"' },
        };
      }
      expect(url).toContain('page_info=abc');
      return { body: { orders: [{ id: 2, name: '#2', total_price: '20', line_items: [] }] } };
    });
    const ingested: string[] = [];
    const adapter = new ShopifyAdapterService(client, fakeSettings(), {
      ingest: async (o) => {
        ingested.push(o.externalId);
        return { created: true, ecomateOrderNumber: null };
      },
    });
    const r = await adapter.pullOrders({ since: new Date('2026-12-01') });
    expect(r.orders.map((o) => o.externalId)).toEqual(['1', '2']);
    expect(ingested).toEqual(['1', '2']);
  });
});

describe('config from ExternalStore (integrator)', () => {
  it('builds config from store + credentials, no SystemSetting', () => {
    const c = shopifyConfigFromStore(
      { domainNormalised: 'mystore.myshopify.com', settings: { syncScope: { stock: false } }, status: 'CONNECTED' },
      { shop: 'mystore.myshopify.com', clientId: 'cid', clientSecret: 'sec' },
    );
    expect(c.shopDomain).toBe('mystore.myshopify.com');
    expect(c.clientId).toBe('cid');
    expect(c.sync).toEqual({ products: true, stock: false, orders: true });
    expect(c.enabled).toBe(true);
  });
});
