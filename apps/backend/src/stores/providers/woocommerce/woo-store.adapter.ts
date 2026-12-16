/**
 * WooCommerce StoreProviderAdapter (Phase 7 integrator): binds WS-C
 * pure client/mapping to the WS-A seam. Credentials from ExternalStore
 * only; mappings in ExternalStoreProduct; orders via the sink.
 * Talks only to Woo core REST — no companion/WooMate dependency.
 */
import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import type {
  RemoteCatalogItem, StoreProviderAdapter, StoreRecord, StoreSyncContext, SyncCounts, TestConnectionResult,
} from '../provider.contract';
import { ExternalOrderSinkService } from '../../external-order-sink.service';
import { StoreDataService } from '../../store-data.service';
import { WooClient } from './woo-client';
import { mapStatusToWoo, mapWooOrderStatus, normalizeWooOrder, normalizeWooProduct, wooStockPayload, type NormalizedWooOrder } from './woo-mapping';
import { WOO_WEBHOOK_DELIVERY_PATH, wooSettingsFromStore, type WooSettings } from './woo-settings';
import { wooPullSince } from './woo-webhook';
import { priceOf, productImages, sellableQty } from '../product-input';

@Injectable()
export class WooStoreAdapter implements StoreProviderAdapter {
  readonly kind = 'WOOCOMMERCE' as const;
  private readonly logger = new Logger(WooStoreAdapter.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly sink: ExternalOrderSinkService,
    private readonly data: StoreDataService,
  ) {}
  private get db(): any { return this.prisma as any; }

  settings(store: StoreRecord, credentials: Record<string, unknown>): WooSettings {
    return wooSettingsFromStore(store as any, credentials);
  }
  private client(store: StoreRecord, credentials: Record<string, unknown>) {
    const settings = this.settings(store, credentials);
    return { settings, client: new WooClient(settings) };
  }
  private siteHost(settings: WooSettings): string {
    try { return new URL(settings.siteUrl).host; } catch { return settings.siteUrl; }
  }

  async ingestNormalized(store: StoreRecord, order: NormalizedWooOrder) {
    const existing = await this.db.order.findFirst({
      where: { externalStoreId: store.id, externalOrderId: order.externalId },
      include: { status: true },
    });
    const decision = mapWooOrderStatus(order.externalStatus, existing?.status?.name ?? null, {
      refundedTotal: order.refundedTotal, orderTotal: order.total,
    });
    return this.sink.ingest(store as any, {
      externalId: order.externalId, externalNumber: order.externalNumber,
      total: order.total, shippingTotal: order.shippingTotal, discountTotal: order.discountTotal,
      customerName: order.customer.name || null, customerPhone: order.customer.phone || null,
      customerEmail: order.customer.email || null, customerNote: null,
      shippingAddress: { ...order.customer }, billingAddress: { ...order.customer },
      items: order.lines.map((l) => ({
        sku: l.sku, name: l.name, quantity: l.quantity,
        price: l.quantity > 0 ? l.total / l.quantity : l.total,
      })),
      targetStatus: decision.targetStatus, paymentStatus: decision.paymentStatus,
      needsReview: decision.needsReview, reason: decision.reason,
      createdAt: order.dateCreated ? new Date(order.dateCreated) : null,
    });
  }

  async testConnection(input: { store: StoreRecord; credentials: Record<string, unknown> }): Promise<TestConnectionResult> {
    const { settings, client } = this.client(input.store, input.credentials);
    const missing = [!settings.siteUrl && 'siteUrl', !settings.consumerKey && 'consumerKey', !settings.consumerSecret && 'consumerSecret'].filter(Boolean);
    if (missing.length) return { ok: false, errorCode: 'credentials_missing', message: `Missing: ${missing.join(', ')}` };
    const r = await client.testConnection();
    return {
      ok: r.reachable && r.authenticated,
      providerStoreId: r.siteUrl ?? settings.siteUrl,
      errorCode: r.authenticated ? undefined : r.reachable ? 'auth_failed' : 'unreachable',
      message: r.error ?? undefined,
    };
  }

  async ensureWebhooks(input: { store: StoreRecord; credentials: Record<string, unknown> }) {
    let credentials = input.credentials;
    let { settings, client } = this.client(input.store, credentials);
    if (!settings.webhookSecret) {
      // Generate + persist into the ExternalStore credential payload.
      credentials = await this.data.mergeCredentials(input.store.id, {
        webhookSecret: randomBytes(32).toString('hex'),
      });
      ({ settings, client } = this.client(input.store, credentials));
    }
    const base = (process.env.PUBLIC_API_BASE_URL || '').replace(/\/+$/, '');
    if (!base.startsWith('https://')) {
      throw new Error('PUBLIC_API_BASE_URL (https) is required to register WooCommerce webhooks');
    }
    const deliveryUrl = `${base}${WOO_WEBHOOK_DELIVERY_PATH}?storeId=${input.store.id}`;
    return { deliveryUrl, ...(await client.ensureWebhooks(deliveryUrl)) } as Record<string, unknown>;
  }

  async importCatalog(input: { store: StoreRecord; credentials: Record<string, unknown>; page: number; pageSize: number; search?: string }) {
    const { client } = this.client(input.store, input.credentials);
    const page = await client.listProducts({ page: input.page, pageSize: input.pageSize });
    let items: RemoteCatalogItem[] = page.items.map((raw: any) => {
      const p = normalizeWooProduct(raw);
      return {
        remoteId: p.externalId, name: p.name, sku: p.skuGenerated ? null : p.sku,
        status: p.status, regularPrice: p.regularPrice || null, salePrice: p.salePrice,
        stockQuantity: p.stockQuantity, imageUrl: p.imageSrcs[0] ?? null,
        variantCount: p.variationIds.length, unsupportedType: !p.supported,
        description: raw.description ?? raw.short_description ?? null, images: p.imageSrcs,
      };
    });
    if (input.search) {
      const q = input.search.toLowerCase();
      items = items.filter((i) => i.name.toLowerCase().includes(q) || (i.sku ?? '').toLowerCase().includes(q));
    }
    return { items, total: page.total };
  }

  private async syncProducts(ctx: StoreSyncContext, withStock: boolean): Promise<SyncCounts> {
    const { settings, client } = this.client(ctx.store, ctx.credentials);
    const rows = await this.data.assignedProducts(ctx.store.id, ctx.productId);
    let succeeded = 0, failed = 0;
    for (const { mapping, product } of rows) {
      try {
        const sku = product.sku ?? product.variants?.[0]?.sku ?? '';
        let externalId: string | null = mapping.externalProductId;
        if (!externalId && sku) {
          const found = await client.findProductBySku(sku);
          externalId = found?.id ? String(found.id) : null;
        }
        const qty = product.variants?.length
          ? product.variants.reduce((s: number, v: any) => s + sellableQty(v), 0)
          : sellableQty(product);
        const payload: Record<string, unknown> = {
          name: product.name, type: 'simple',
          status: product.isActive && product.status === 'active' ? 'publish' : 'draft',
          description: product.description ?? '', short_description: product.shortDesc ?? '',
          sku: sku || undefined,
          regular_price: String(priceOf(product.basePrice, priceOf(product.variants?.[0]?.price))),
          sale_price: product.salePrice ? String(priceOf(product.salePrice)) : '',
          images: productImages(product),
          ...(withStock ? wooStockPayload(qty, settings.stockExactThreshold) : {}),
        };
        const r = await client.upsertProduct(externalId, payload);
        await this.data.saveMapping(ctx.store.id, product.id, { externalProductId: r.externalId });
        await this.data.markMapping(ctx.store.id, product.id, true);
        succeeded += 1;
      } catch (err) {
        failed += 1;
        await this.data.markMapping(ctx.store.id, product.id, false, (err as Error).message);
        await this.data.raiseIssue(ctx.store.id, 'product_sync_failed', 'product', product.id, (err as Error).message);
      }
    }
    return { total: rows.length, succeeded, failed, skipped: 0 };
  }

  private async syncStock(ctx: StoreSyncContext): Promise<SyncCounts> {
    const { client } = this.client(ctx.store, ctx.credentials);
    const rows = await this.data.assignedProducts(ctx.store.id, ctx.productId);
    let succeeded = 0, failed = 0, skipped = 0;
    for (const { mapping, product } of rows) {
      if (!mapping.externalProductId) { skipped += 1; continue; }
      try {
        const qty = product.variants?.length
          ? product.variants.reduce((s: number, v: any) => s + sellableQty(v), 0)
          : sellableQty(product);
        await client.publishStock(mapping.externalProductId, qty);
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
    const { settings, client } = this.client(ctx.store, ctx.credentials);
    const host = this.siteHost(settings);
    const ingestOne = async (raw: any) => {
      const order = normalizeWooOrder(raw, host);
      const r = await this.ingestNormalized(ctx.store, order);
      if (order.ecomateOrderNumber !== r.displayId) {
        await client.writeOrderNumber(order.externalId, r.displayId).catch((e) =>
          this.logger.warn(`Woo write-back failed ${order.externalId}: ${e.message}`));
      }
      return r;
    };
    if (ctx.externalOrderId) {
      await ingestOne(await client.getOrder(ctx.externalOrderId));
      return { total: 1, succeeded: 1, failed: 0, skipped: 0 };
    }
    const storeRow = await this.db.externalStore.findUnique({ where: { id: ctx.store.id }, select: { lastSyncAt: true, settings: true } });
    const cursor = (storeRow?.settings as any)?.orderCursor;
    const since = wooPullSince(cursor ? new Date(cursor) : storeRow?.lastSyncAt ?? null, settings.orderPullOverlapMinutes);
    let total = 0, succeeded = 0, failed = 0;
    for (let page = 1; page <= 20; page++) {
      const r = await client.listOrders({ modifiedAfter: since, page });
      for (const raw of r.items) {
        total += 1;
        try { await ingestOne(raw); succeeded += 1; }
        catch (err) { failed += 1; await ctx.log('error', `Woo order ingest failed: ${(err as Error).message}`); }
      }
      if (!r.hasMore) break;
    }
    const settingsJson = { ...((storeRow?.settings as object) ?? {}), orderCursor: new Date().toISOString() };
    await this.db.externalStore.update({ where: { id: ctx.store.id }, data: { settings: settingsJson } }).catch(() => null);
    return { total, succeeded, failed, skipped: 0 };
  }

  private async pushOrders(ctx: StoreSyncContext): Promise<SyncCounts> {
    const { client } = this.client(ctx.store, ctx.credentials);
    const orders = await this.db.order.findMany({
      where: { externalStoreId: ctx.store.id, externalOrderId: { not: null },
        updatedAt: { gte: new Date(Date.now() - 7 * 24 * 3600_000) } },
      include: { status: true }, take: 200, orderBy: { updatedAt: 'desc' },
    });
    let succeeded = 0, failed = 0, skipped = 0;
    for (const order of orders) {
      const target = mapStatusToWoo(order.status.name);
      try {
        if (target) await client.pushOrderStatus(order.externalOrderId, target);
        await client.writeOrderNumber(order.externalOrderId, order.displayId);
        succeeded += 1;
      } catch (err) { failed += 1; }
      if (!target) skipped += 0; // write-back still counts as pushed
    }
    return { total: orders.length, succeeded, failed, skipped };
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
        await ctx.log('info', 'WooCommerce webhooks ensured', r as any);
        return { total: 1, succeeded: 1, failed: 0, skipped: 0 };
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
