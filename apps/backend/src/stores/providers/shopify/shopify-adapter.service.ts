/**
 * Shopify adapter operations (Phase 7 WS-B) — MT shopify.provider.ts
 * behaviour adapted to ST BYO single-store:
 * product/stock push, order pull, webhook registration + HMAC verify,
 * dual-number write-back, Delivered→fulfill / Cancelled→cancel.
 *
 * Idempotency: product push adopts by stored mapping, else by SKU
 * lookup, else creates — re-running never duplicates. Stock set is
 * aggregate-correct (managed location absorbs the delta, merchant
 * locations untouched). Tag write-back read-then-replaces only our
 * `ecomate-*` tags and no-ops when already correct. Order ingest
 * dedupes on Shopify externalId in the WS-A sink; webhook deliveries
 * dedupe on X-Shopify-Webhook-Id.
 */
import { Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import { ShopifyClientService } from './shopify-client.service';
import { missingOf } from './shopify-config';
import type { ShopifyConfig } from './shopify.contract';
import { outboundAction, statusSlug } from './shopify-status-map';
import {
  SHOPIFY_INGEST_TAG,
  SHOPIFY_REST_OPTION_LIMIT,
  SHOPIFY_REST_VARIANT_LIMIT,
  SHOPIFY_WEBHOOK_PATH,
  SHOPIFY_WEBHOOK_TOPICS,
  ShopifyError,
  type EcoMateOrderStatus,
  type NormalizedShopifyOrder,
  type ShopifyMappingStore,
  type ShopifyOrderSink,
  type ShopifyProductInput,
} from './shopify.contract';

const s = (v: unknown): string => (v == null ? '' : String(v));
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Pure Shopify REST order → normalized (allowlisted fields only). */
export function normalizeShopifyOrder(raw: Record<string, any>): NormalizedShopifyOrder {
  const r = raw ?? {};
  const shipping = (r.shipping_address ?? {}) as Record<string, any>;
  const billing = (r.billing_address ?? {}) as Record<string, any>;
  const customer = (r.customer ?? {}) as Record<string, any>;
  const tags = s(r.tags).split(',').map((t) => t.trim()).filter(Boolean);
  const ecoTag = tags.find((t) => /^ecomate-order:/i.test(t));
  const shippingLines = Array.isArray(r.shipping_lines) ? r.shipping_lines : null;
  const date = (v: unknown) => {
    const ms = Date.parse(s(v));
    return Number.isFinite(ms) ? new Date(ms) : null;
  };
  return {
    externalId: s(r.id),
    shopifyOrderName: s(r.name) || null,
    externalTotal: num(r.total_price),
    currency: s(r.currency) || 'BDT',
    createdAt: date(r.created_at),
    updatedAt: date(r.updated_at),
    customerName:
      [shipping.first_name, shipping.last_name].filter(Boolean).join(' ') ||
      [customer.first_name, customer.last_name].filter(Boolean).join(' ') ||
      s(shipping.name) || null,
    customerPhone: s(shipping.phone || r.phone || customer.phone || billing.phone) || null,
    customerEmail: s(r.email || customer.email || billing.email) || null,
    customerNote: s(r.note) || null,
    shippingAddress: shipping,
    billingAddress: billing,
    shippingTotal: shippingLines
      ? shippingLines.reduce((sum: number, l: any) => sum + num(l?.price), 0)
      : null,
    discountTotal: r.total_discounts == null ? null : num(r.total_discounts),
    items: (Array.isArray(r.line_items) ? r.line_items : []).map((li: any) => ({
      sku: s(li.sku),
      name: s(li.title || li.name),
      quantity: Math.max(1, Math.floor(num(li.quantity)) || 1),
      price: num(li.price),
      shopifyProductId: li.product_id == null ? null : s(li.product_id),
      shopifyVariantId: li.variant_id == null ? null : s(li.variant_id),
    })),
    financialStatus: s(r.financial_status) || null,
    fulfillmentStatus: s(r.fulfillment_status) || null,
    cancelledAt: s(r.cancelled_at) || null,
    tags,
    ecomateOrderNumber: ecoTag ? ecoTag.split(':').slice(1).join(':') : null,
  };
}

/** Per-store operations object (integrator constructs per ExternalStore). */
export class ShopifyAdapterService {
  private readonly logger = new Logger(ShopifyAdapterService.name);
  private locationCache: string | null = null;

  constructor(
    private readonly client: ShopifyClientService,
    private readonly cfg: ShopifyConfig,
    private readonly sink?: ShopifyOrderSink,
    private readonly mappings?: ShopifyMappingStore,
    /** Webhook delivery URL for this store (…/webhook?storeId=<id>). */
    private readonly webhookAddress?: string,
  ) {}

  /** Probe shop.json; reports served API version (fall-forward is loud). */
  async testConnection() {
    const c = this.cfg;
    if (missingOf(c).length) {
      return { reachable: false, authenticated: false, missing: missingOf(c) };
    }
    const { data, headers } = await this.client.call('GET', '/shop.json');
    const shop = data?.shop ?? {};
    return {
      reachable: true,
      authenticated: true,
      shopName: shop.name ?? null,
      myshopifyDomain: shop.myshopify_domain ?? c.shopDomain,
      currency: shop.currency ?? null,
      plan: shop.plan_display_name ?? shop.plan_name ?? null,
      apiVersionServed: headers.get('x-shopify-api-version'),
    };
  }

  // ── Product + stock push ──────────────────────────────────────────

  private async findVariantBySku(sku: string): Promise<{ productId: string; variantId: string } | null> {
    if (!sku) return null;
    const data = await this.client.graphql(
      `query($q:String!){ productVariants(first:1, query:$q){ nodes{ id product{ id } } } }`,
      { q: `sku:${sku}` },
    );
    const node = data?.data?.productVariants?.nodes?.[0];
    if (!node) return null;
    const gid = (v: string) => s(v).split('/').pop()!;
    return { productId: gid(node.product.id), variantId: gid(node.id) };
  }

  async pushProduct(input: ShopifyProductInput) {
    const c = await this.client.config();
    if (!c.enabled || !c.sync.products) {
      return { skipped: true, reason: 'products sync disabled' };
    }
    if (input.variants.length > SHOPIFY_REST_VARIANT_LIMIT) {
      throw new ShopifyError(
        `[shopify] ${input.variants.length} variants exceeds REST limit ${SHOPIFY_REST_VARIANT_LIMIT} — split the product or use GraphQL bulk (not in this slice)`,
        'permanent',
      );
    }
    const optionNames = [...new Set(input.variants.flatMap((v) => Object.keys(v.options ?? {})))];
    if (optionNames.length > SHOPIFY_REST_OPTION_LIMIT) {
      throw new ShopifyError(
        `[shopify] ${optionNames.length} options exceeds limit ${SHOPIFY_REST_OPTION_LIMIT}`,
        'permanent',
      );
    }
    const variantPayload = input.variants.map((v) => ({
      sku: v.sku,
      price: v.price.toFixed(2),
      ...(v.compareAtPrice != null && v.compareAtPrice > v.price
        ? { compare_at_price: v.compareAtPrice.toFixed(2) }
        : {}),
      ...(v.barcode ? { barcode: v.barcode } : {}),
      ...(v.weightKg != null ? { weight: v.weightKg, weight_unit: 'kg' } : {}),
      inventory_management: 'shopify',
      inventory_policy: 'deny',
      ...Object.fromEntries(
        optionNames.map((name, i) => [`option${i + 1}`, v.options?.[name] ?? 'Default']),
      ),
    }));
    const productPayload: Record<string, unknown> = {
      title: input.title,
      body_html: input.descriptionHtml ?? '',
      vendor: input.vendor ?? '',
      product_type: input.productType ?? '',
      tags: (input.tags ?? []).join(', '),
      status: input.status ?? 'active',
      ...(optionNames.length ? { options: optionNames.map((name) => ({ name })) } : {}),
      variants: variantPayload,
      ...(input.images?.length ? { images: input.images } : {}),
    };

    // Adopt: stored mapping → SKU lookup → create. Never duplicate.
    let shopifyProductId = (await this.mappings?.getProductRef(input.productId)) ?? null;
    if (!shopifyProductId && input.variants[0]?.sku) {
      shopifyProductId = (await this.findVariantBySku(input.variants[0].sku))?.productId ?? null;
    }
    let remote: any;
    if (shopifyProductId) {
      try {
        remote = (await this.client.rest('PUT', `/products/${shopifyProductId}.json`, {
          product: { id: shopifyProductId, ...productPayload },
        })).product;
      } catch (err) {
        if ((err as ShopifyError).status !== 404) throw err;
        shopifyProductId = null; // deleted on Shopify — recreate below
      }
    }
    if (!shopifyProductId) {
      remote = (await this.client.rest('POST', '/products.json', { product: productPayload })).product;
      shopifyProductId = s(remote.id);
    }
    await this.mappings?.saveProductRef(input.productId, shopifyProductId);
    const remoteVariants: any[] = remote?.variants ?? [];
    for (const [i, v] of input.variants.entries()) {
      const rv = remoteVariants.find((x) => s(x.sku) === v.sku) ?? remoteVariants[i];
      if (rv?.id) await this.mappings?.saveVariantRef(input.productId, v.key, s(rv.id));
      if (c.sync.stock && v.quantity != null && rv?.inventory_item_id) {
        await this.setStock(s(rv.id), s(rv.inventory_item_id), v.quantity);
      }
    }
    return { skipped: false, shopifyProductId };
  }

  private async resolveLocationId(): Promise<string> {
    const c = await this.client.config();
    if (c.locationId) return c.locationId;
    if (this.locationCache) return this.locationCache;
    const { locations } = await this.client.rest('GET', '/locations.json?limit=250');
    const first = (locations ?? []).find((l: any) => l.active !== false) ?? locations?.[0];
    if (!first?.id) {
      throw new ShopifyError('[shopify] store exposes no inventory location', 'permanent');
    }
    this.locationCache = s(first.id);
    return this.locationCache;
  }

  /** Aggregate-correct stock set (MT P13): managed location absorbs the
   *  delta so total sellable = target; merchant locations untouched.
   *  Capped mode projects min(qty, cap) above the cap band. */
  async setStock(variantId: string, inventoryItemId: string, quantity: number) {
    const c = await this.client.config();
    let target = Math.max(0, Math.floor(quantity));
    if (c.stockMode === 'capped' && target > c.stockCap) target = c.stockCap;
    const locationId = await this.resolveLocationId();
    await this.client
      .rest('PUT', `/variants/${variantId}.json`, {
        variant: { id: variantId, inventory_management: 'shopify', inventory_policy: 'deny' },
      })
      .catch(() => null);
    await this.client
      .rest('PUT', `/inventory_items/${inventoryItemId}.json`, {
        inventory_item: { id: inventoryItemId, tracked: true },
      })
      .catch(() => null);
    const levels = await this.client
      .rest('GET', `/inventory_levels.json?inventory_item_ids=${inventoryItemId}`)
      .catch(() => ({ inventory_levels: [] }));
    let others = 0;
    let managedStocked = false;
    for (const l of levels.inventory_levels ?? []) {
      if (s(l.location_id) === locationId) managedStocked = true;
      else others += num(l.available);
    }
    if (!managedStocked) {
      await this.client
        .rest('POST', '/inventory_levels/connect.json', {
          location_id: locationId,
          inventory_item_id: inventoryItemId,
        })
        .catch(() => null);
    }
    await this.client.rest('POST', '/inventory_levels/set.json', {
      location_id: locationId,
      inventory_item_id: inventoryItemId,
      available: Math.max(0, target - others),
    });
    return { target };
  }

  // ── Order pull (reconcile; webhooks are the fast path) ───────────

  async pullOrders(opts: { since?: Date; limitPages?: number } = {}) {
    const c = await this.client.config();
    if (!c.enabled || !c.sync.orders) return { skipped: true, orders: [] as NormalizedShopifyOrder[] };
    const since = opts.since ?? new Date(Date.now() - 3 * 24 * 3600 * 1000);
    const orders: NormalizedShopifyOrder[] = [];
    let pageInfo: string | null = null;
    for (let page = 0; page < (opts.limitPages ?? 20); page++) {
      const params = new URLSearchParams({ limit: '250' });
      if (pageInfo) params.set('page_info', pageInfo);
      else {
        params.set('status', 'any');
        params.set('updated_at_min', since.toISOString());
      }
      const { data, headers } = await this.client.call('GET', `/orders.json?${params}`);
      for (const raw of data?.orders ?? []) orders.push(normalizeShopifyOrder(raw));
      const link = headers.get('link') ?? '';
      pageInfo = /<[^>]*[?&]page_info=([^>&]+)>;\s*rel="next"/.exec(link)?.[1] ?? null;
      if (!pageInfo) break;
    }
    let ingested = 0;
    if (this.sink) {
      for (const order of orders) {
        const r = await this.sink.ingest(order, { source: 'pull' });
        if (r.created) ingested += 1;
        if (r.ecomateOrderNumber) {
          await this.writeOrderNumber(order.externalId, r.ecomateOrderNumber).catch((e) =>
            this.logger.warn(`write-back failed for ${order.externalId}: ${e.message}`),
          );
        }
      }
    }
    return { skipped: false, orders, ingested };
  }

  // ── Webhooks ──────────────────────────────────────────────────────

  /** HMAC-SHA256 base64 over exact raw bytes; fail-closed, constant-time.
   *  Secret = webhookSecret ?? clientSecret (legacy: API secret key —
   *  client must paste it into webhookSecret). Shop header must match. */
  async verifyWebhook(
    headers: Record<string, string | string[] | undefined>,
    rawBody: Buffer | string,
  ): Promise<{ valid: boolean; reason?: string; deliveryId?: string; topic?: string }> {
    const c = this.cfg;
    const secret = c.webhookSecret || c.clientSecret || '';
    if (!secret) return { valid: false, reason: 'no-secret-configured' };
    const get = (name: string) => {
      const v = headers[name] ?? headers[name.toLowerCase()];
      return Array.isArray(v) ? v[0] : v;
    };
    const signature = get('x-shopify-hmac-sha256');
    if (!signature) return { valid: false, reason: 'missing-signature' };
    const shop = get('x-shopify-shop-domain');
    if (c.shopDomain && shop && shop.toLowerCase() !== c.shopDomain) {
      return { valid: false, reason: 'shop-mismatch' };
    }
    const raw = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
    const expected = createHmac('sha256', secret).update(raw).digest('base64');
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return { valid: false, reason: 'bad-signature' };
    }
    const deliveryId = get('x-shopify-webhook-id');
    if (!deliveryId) return { valid: false, reason: 'missing-delivery-id' };
    return { valid: true, deliveryId, topic: get('x-shopify-topic') };
  }

  /** Register/heal our webhooks; other integrations' hooks untouched.
   *  Protected-customer-data refusal on order topics is reported, not
   *  fatal — pull/reconcile still ingests. */
  async ensureWebhooks() {
    const c = await this.client.config();
    const base = (c.callbackBaseUrl || process.env.PUBLIC_API_BASE_URL || '')
      .trim()
      .replace(/\/+$/, '');
    if (!base.startsWith('https://')) {
      throw new ShopifyError(
        '[shopify] PUBLIC_API_BASE_URL (https) is required to register webhooks',
        'not_configured',
      );
    }
    const address = this.webhookAddress ?? `${base}${SHOPIFY_WEBHOOK_PATH}`;
    const existing: any[] = [];
    let sinceId: string | undefined;
    for (let page = 0; page < 10; page++) {
      const q = `/webhooks.json?limit=250${sinceId ? `&since_id=${sinceId}` : ''}`;
      const { webhooks } = await this.client.rest('GET', q);
      existing.push(...(webhooks ?? []));
      if ((webhooks ?? []).length < 250) break;
      sinceId = s(webhooks[webhooks.length - 1].id);
    }
    const registered: string[] = [];
    const failed: { topic: string; reason: string }[] = [];
    for (const topic of SHOPIFY_WEBHOOK_TOPICS) {
      const ours = existing.filter(
        (h) => h.topic === topic && s(h.address).endsWith(SHOPIFY_WEBHOOK_PATH),
      );
      if (ours.length === 1 && ours[0].address === address) {
        registered.push(topic);
        continue;
      }
      try {
        for (const hook of ours) await this.client.rest('DELETE', `/webhooks/${hook.id}.json`);
        await this.client.rest('POST', '/webhooks.json', {
          webhook: { topic, address, format: 'json' },
        });
        registered.push(topic);
      } catch (err) {
        failed.push({ topic, reason: (err as Error).message });
      }
    }
    return { address, registered, failed };
  }

  async getOrder(externalId: string) {
    const { order } = await this.client.rest('GET', `/orders/${externalId}.json`);
    return order ? normalizeShopifyOrder(order) : null;
  }

  async listProducts(page = 1, pageSize = 50) {
    const { products } = await this.client.rest(
      'GET', `/products.json?limit=${Math.min(pageSize, 250)}&page=${Math.max(1, page)}`,
    );
    return (products ?? []) as any[];
  }

  // ── Dual-number + status write-back ──────────────────────────────

  /** EcoMate number + status onto the Shopify order: searchable tags
   *  `ecomate-order:<n>` / `ecomate-status:<slug>` + display metafields.
   *  Merchant tags preserved; same values again = no-op. This is what
   *  lets customer tracking accept BOTH numbers (theme/app reads tags). */
  async writeOrderNumber(
    shopifyOrderId: string,
    ecomateOrderNumber: string,
    status?: EcoMateOrderStatus,
  ) {
    const number = ecomateOrderNumber.trim();
    if (!number) return { skipped: true, reason: 'empty order number' };
    const { order } = await this.client.rest(
      'GET',
      `/orders/${shopifyOrderId}.json?fields=id,tags`,
    );
    const existing = s(order?.tags).split(',').map((t) => t.trim()).filter(Boolean);
    const kept = existing.filter((t) => !/^ecomate-(order|status):/i.test(t));
    if (!kept.some((t) => t.toLowerCase() === SHOPIFY_INGEST_TAG.toLowerCase())) {
      kept.push(SHOPIFY_INGEST_TAG);
    }
    const wanted = [
      ...kept,
      `ecomate-order:${number}`,
      ...(status ? [`ecomate-status:${statusSlug(status)}`] : []),
    ];
    const same =
      wanted.length === existing.length &&
      wanted.every((t) => existing.some((e) => e.toLowerCase() === t.toLowerCase()));
    if (same) return { skipped: true, reason: 'tags already present' };
    await this.client.rest('PUT', `/orders/${shopifyOrderId}.json`, {
      order: {
        id: shopifyOrderId,
        tags: wanted.join(', '),
        metafields: [
          { namespace: 'ecomate', key: 'order_number', value: number, type: 'single_line_text_field' },
          ...(status
            ? [{ namespace: 'ecomate', key: 'status', value: statusSlug(status), type: 'single_line_text_field' }]
            : []),
        ],
      },
    });
    return { skipped: false };
  }

  /** Push an EcoMate status change: tag always; native action only for
   *  Delivered (fulfill) and Cancelled (cancel). Already-fulfilled /
   *  already-cancelled on Shopify = success (idempotent). */
  async pushOrderStatus(
    shopifyOrderId: string,
    status: EcoMateOrderStatus,
    ecomateOrderNumber?: string,
  ) {
    const action = outboundAction(status);
    if (ecomateOrderNumber) {
      await this.writeOrderNumber(shopifyOrderId, ecomateOrderNumber, status);
    }
    if (action === 'tag_only') return { action };
    const { order } = await this.client.rest(
      'GET',
      `/orders/${shopifyOrderId}.json?fields=id,fulfillment_status,cancelled_at`,
    );
    if (action === 'cancel') {
      if (order?.cancelled_at) return { action, already: true };
      await this.client.rest('POST', `/orders/${shopifyOrderId}/cancel.json`, {
        restock: true,
        email: false,
      });
      return { action };
    }
    // fulfill
    if (s(order?.fulfillment_status).toLowerCase() === 'fulfilled') {
      return { action, already: true };
    }
    const { fulfillment_orders } = await this.client.rest(
      'GET',
      `/orders/${shopifyOrderId}/fulfillment_orders.json`,
    );
    const open = (fulfillment_orders ?? []).filter(
      (fo: any) =>
        s(fo.status).toLowerCase() === 'open' &&
        (!Array.isArray(fo.supported_actions) ||
          fo.supported_actions.some((a: unknown) => s(a).toLowerCase() === 'create_fulfillment')),
    );
    if (!open.length) {
      throw new ShopifyError(
        '[shopify] no open fulfillment order — the custom app needs read/write_merchant_managed_fulfillment_orders scopes, then re-run',
        'auth',
      );
    }
    for (const fo of open) {
      await this.client.rest('POST', `/fulfillment_orders/${fo.id}/fulfillments.json`, {
        fulfillment: {
          line_items_by_fulfillment_order: [{ fulfillment_order_id: fo.id }],
          notify_customer: false,
        },
      });
    }
    return { action };
  }
}
