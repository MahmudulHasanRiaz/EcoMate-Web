/**
 * Shopify StoreProviderAdapter (Phase 7 integrator): binds WS-B logic
 * to the WS-A seam. Credentials come from ExternalStore only; mappings
 * in ExternalStoreProduct; orders through ExternalOrderSinkService.
 */
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import type {
  RemoteCatalogItem, StoreProviderAdapter, StoreRecord, StoreSyncContext, SyncCounts, TestConnectionResult,
} from '../provider.contract';
import { ExternalOrderSinkService } from '../../external-order-sink.service';
import { StoreDataService } from '../../store-data.service';
import { ShopifyAdapterService, normalizeShopifyOrder } from './shopify-adapter.service';
import { ShopifyClientService } from './shopify-client.service';
import { missingOf, shopifyConfigFromStore } from './shopify-config';
import { suggestInboundStatus } from './shopify-status-map';
import { ShopifyError, type NormalizedShopifyOrder } from './shopify.contract';
import { priceOf, productImages, sellableQty, variantOptions } from '../product-input';

@Injectable()
export class ShopifyStoreAdapter implements StoreProviderAdapter {
  readonly kind = 'SHOPIFY' as const;
  private readonly logger = new Logger(ShopifyStoreAdapter.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly sink: ExternalOrderSinkService,
    private readonly data: StoreDataService,
  ) {}
  private get db(): any { return this.prisma as any; }

  private ops(store: StoreRecord, credentials: Record<string, unknown>) {
    const config = shopifyConfigFromStore(store as any, credentials);
    const client = new ShopifyClientService(config);
    const base = (config.callbackBaseUrl || process.env.PUBLIC_API_BASE_URL || '').replace(/\/+$/, '');
    const webhookAddress = base ? `${base}/api/sales-channels/shopify/webhook?storeId=${store.id}` : undefined;
    const mappings = {
      claimDelivery: (deliveryId: string) => this.data.claimDelivery(store.id, deliveryId),
      getProductRef: async (productId: string) =>
        (await this.data.getMapping(store.id, productId))?.externalProductId ?? null,
      saveProductRef: async (productId: string, ref: string) => {
        await this.data.saveMapping(store.id, productId, { externalProductId: ref });
      },
      getVariantRef: async (productId: string, key: string) => {
        const m = await this.data.getMapping(store.id, productId);
        return (m?.variantRefs as any)?.[key] ?? null;
      },
      saveVariantRef: async (productId: string, key: string, ref: string) => {
        const m = await this.data.getMapping(store.id, productId);
        await this.data.saveMapping(store.id, productId, {
          variantRefs: { ...((m?.variantRefs as object) ?? {}), [key]: ref },
        });
      },
    };
    const orderSink = {
      ingest: async (order: NormalizedShopifyOrder) => {
        const r = await this.ingestNormalized(store, order);
        return { created: r.created, ecomateOrderNumber: r.displayId };
      },
    };
    return { config, client, ops: new ShopifyAdapterService(client, config, orderSink, mappings, webhookAddress) };
  }

  async ingestNormalized(store: StoreRecord, order: NormalizedShopifyOrder) {
    const existing = await this.db.order.findFirst({
      where: { externalStoreId: store.id, externalOrderId: order.externalId }, select: { id: true },
    });
    const suggestion = suggestInboundStatus(order, !existing);
    return this.sink.ingest(store as any, {
      externalId: order.externalId,
      externalNumber: order.shopifyOrderName,
      total: order.externalTotal,
      shippingTotal: order.shippingTotal ?? 0,
      discountTotal: order.discountTotal ?? 0,
      customerName: order.customerName, customerPhone: order.customerPhone,
      customerEmail: order.customerEmail, customerNote: order.customerNote,
      shippingAddress: order.shippingAddress, billingAddress: order.billingAddress,
      items: order.items.map((i) => ({ sku: i.sku, name: i.name, quantity: i.quantity, price: i.price })),
      targetStatus: suggestion.status, paymentStatus: suggestion.paymentStatus,
      reason: suggestion.reason, createdAt: order.createdAt,
    });
  }

  async testConnection(input: { store: StoreRecord; credentials: Record<string, unknown> }): Promise<TestConnectionResult> {
    const { config, ops } = this.ops(input.store, input.credentials);
    const missing = missingOf(config);
    if (missing.length) return { ok: false, errorCode: 'credentials_missing', message: `Missing: ${missing.join(', ')}` };
    try {
      const r = await ops.testConnection();
      return {
        ok: !!r.reachable && !!r.authenticated,
        providerStoreId: (r as any).myshopifyDomain ?? config.shopDomain ?? undefined,
        capabilities: { shopName: (r as any).shopName, currency: (r as any).currency, apiVersionServed: (r as any).apiVersionServed },
        errorCode: r.reachable ? undefined : 'unreachable',
      };
    } catch (err) {
      const e = err as ShopifyError;
      return { ok: false, errorCode: e.kind === 'auth' ? 'auth_failed' : e.kind ?? 'probe_failed', message: e.message };
    }
  }

  async ensureWebhooks(input: { store: StoreRecord; credentials: Record<string, unknown> }) {
    const { ops } = this.ops(input.store, input.credentials);
    return { ...(await ops.ensureWebhooks()) } as Record<string, unknown>;
  }

  async importCatalog(input: { store: StoreRecord; credentials: Record<string, unknown>; page: number; pageSize: number }) {
    const { ops } = this.ops(input.store, input.credentials);
    const products = await ops.listProducts(input.page, input.pageSize);
    const items: RemoteCatalogItem[] = products.map((p: any) => ({
      remoteId: String(p.id), name: p.title ?? '', sku: p.variants?.[0]?.sku ?? null,
      status: p.status, regularPrice: priceOf(p.variants?.[0]?.compare_at_price, priceOf(p.variants?.[0]?.price)) || null,
      salePrice: p.variants?.[0]?.compare_at_price ? priceOf(p.variants[0].price) : null,
      stockQuantity: p.variants?.reduce((s: number, v: any) => s + (Number(v.inventory_quantity) || 0), 0) ?? null,
      imageUrl: p.image?.src ?? p.images?.[0]?.src ?? null,
      variantCount: p.variants?.length ?? 0,
      description: p.body_html ?? null,
      images: (p.images ?? []).map((i: any) => i.src).filter(Boolean),
    }));
    return { items, total: null };
  }

  private async syncProducts(ctx: StoreSyncContext, withStock: boolean): Promise<SyncCounts> {
    const { ops } = this.ops(ctx.store, ctx.credentials);
    const rows = await this.data.assignedProducts(ctx.store.id, ctx.productId);
    let succeeded = 0, failed = 0;
    for (const { product } of rows) {
      try {
        const variants = (product.variants?.length ? product.variants : [null]).map((v: any) => ({
          key: v?.id ?? product.id,
          sku: v?.sku ?? product.sku ?? '',
          price: priceOf(v?.salePrice, priceOf(v?.price, priceOf(product.salePrice, priceOf(product.basePrice)))),
          compareAtPrice: v?.salePrice ? priceOf(v.price) : product.salePrice ? priceOf(product.basePrice) : null,
          options: v ? variantOptions(v) : {},
          quantity: withStock ? sellableQty(v ?? product) : null,
        }));
        await ops.pushProduct({
          productId: product.id, title: product.name,
          descriptionHtml: product.description ?? product.shortDesc ?? '',
          productType: product.category?.name ?? '',
          tags: Array.isArray(product.tags) ? product.tags.map(String) : [],
          status: product.isActive && product.status === 'active' ? 'active' : 'draft',
          images: productImages(product), variants,
        });
        await this.data.markMapping(ctx.store.id, product.id, true);
        succeeded += 1;
      } catch (err) {
        failed += 1;
        await this.data.markMapping(ctx.store.id, product.id, false, (err as Error).message);
        await this.data.raiseIssue(ctx.store.id, 'product_sync_failed', 'product', product.id, (err as Error).message);
        await ctx.log('error', `Shopify product push failed: ${product.name}`, { productId: product.id });
      }
    }
    return { total: rows.length, succeeded, failed, skipped: 0 };
  }

  private async syncStock(ctx: StoreSyncContext): Promise<SyncCounts> {
    const { ops, client } = this.ops(ctx.store, ctx.credentials);
    const rows = await this.data.assignedProducts(ctx.store.id, ctx.productId);
    let succeeded = 0, failed = 0, skipped = 0;
    for (const { mapping, product } of rows) {
      if (!mapping.externalProductId) { skipped += 1; continue; }
      try {
        const { product: remote } = await client.rest('GET', `/products/${mapping.externalProductId}.json?fields=id,variants`);
        const refs = (mapping.variantRefs ?? {}) as Record<string, string>;
        const variants = product.variants?.length ? product.variants : [null];
        for (const v of variants) {
          const ref = refs[v?.id ?? product.id] ?? remote?.variants?.find((x: any) => x.sku === (v?.sku ?? product.sku))?.id;
          const rv = remote?.variants?.find((x: any) => String(x.id) === String(ref));
          if (!rv?.inventory_item_id) { skipped += 1; continue; }
          await ops.setStock(String(rv.id), String(rv.inventory_item_id), sellableQty(v ?? product));
        }
        await this.data.markMapping(ctx.store.id, product.id, true);
        succeeded += 1;
      } catch (err) {
        failed += 1;
        await this.data.markMapping(ctx.store.id, product.id, false, (err as Error).message);
      }
    }
    return { total: rows.length, succeeded, failed, skipped };
  }

  private async syncOrders(ctx: StoreSyncContext): Promise<SyncCounts> {
    const { ops } = this.ops(ctx.store, ctx.credentials);
    if (ctx.externalOrderId) {
      const order = await ops.getOrder(ctx.externalOrderId);
      if (!order) return { total: 0, succeeded: 0, skipped: 1, failed: 0 };
      const r = await this.ingestNormalized(ctx.store, order);
      await ops.writeOrderNumber(order.externalId, r.displayId).catch(() => null);
      return { total: 1, succeeded: 1, skipped: 0, failed: 0 };
    }
    const settings = (ctx.store.settings ?? {}) as Record<string, any>;
    const since = settings.orderCursor
      ? new Date(new Date(settings.orderCursor).getTime() - 5 * 60_000)
      : new Date(Date.now() - 3 * 24 * 3600_000);
    const r = await ops.pullOrders({ since });
    await this.db.externalStore.update({
      where: { id: ctx.store.id },
      data: { settings: { ...settings, orderCursor: new Date().toISOString() } },
    }).catch(() => null);
    return { total: r.orders.length, succeeded: r.orders.length, skipped: 0, failed: 0 };
  }

  private async pushOrders(ctx: StoreSyncContext): Promise<SyncCounts> {
    const { ops } = this.ops(ctx.store, ctx.credentials);
    const orders = await this.db.order.findMany({
      where: { externalStoreId: ctx.store.id, externalOrderId: { not: null },
        updatedAt: { gte: new Date(Date.now() - 7 * 24 * 3600_000) } },
      include: { status: true }, take: 200, orderBy: { updatedAt: 'desc' },
    });
    let succeeded = 0, failed = 0;
    for (const order of orders) {
      try {
        await ops.pushOrderStatus(order.externalOrderId, order.status.name, order.displayId);
        succeeded += 1;
      } catch (err) {
        failed += 1;
        await ctx.log('warn', `Shopify status push failed ${order.displayId}: ${(err as Error).message}`);
      }
    }
    return { total: orders.length, succeeded, failed, skipped: 0 };
  }

  async sync(ctx: StoreSyncContext): Promise<SyncCounts> {
    const scope = (ctx.store.settings as any)?.syncScope ?? {};
    switch (ctx.scope) {
      case 'PRODUCT': return this.syncProducts(ctx, scope.stock !== false);
      case 'STOCK': return this.syncStock(ctx);
      case 'ORDER_INGEST': return this.syncOrders(ctx);
      case 'ORDER_PUSH': return this.pushOrders(ctx);
      case 'MAINTENANCE': {
        const r = await this.ensureWebhooks({ store: ctx.store, credentials: ctx.credentials });
        await ctx.log('info', 'Shopify webhooks ensured', r as any);
        return { total: 1, succeeded: 1, failed: ((r as any).failed?.length ?? 0), skipped: 0 };
      }
      case 'RECONCILE': {
        const parts: SyncCounts[] = [];
        if (scope.products !== false) parts.push(await this.syncProducts(ctx, scope.stock !== false));
        if (scope.orders !== false) parts.push(await this.syncOrders(ctx));
        return parts.reduce((a, p) => ({
          total: (a.total ?? 0) + (p.total ?? 0), succeeded: (a.succeeded ?? 0) + (p.succeeded ?? 0),
          failed: (a.failed ?? 0) + (p.failed ?? 0), skipped: (a.skipped ?? 0) + (p.skipped ?? 0),
        }), {} as SyncCounts);
      }
      default: return { total: 0, succeeded: 0, skipped: 1, failed: 0 };
    }
  }
}

export { normalizeShopifyOrder };
