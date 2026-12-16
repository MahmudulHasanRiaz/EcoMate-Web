/**
 * Provider webhooks (Phase 7 integrator):
 *   POST /sales-channels/shopify/webhook?storeId=<id>
 *   POST /sales-channels/woocommerce/webhook?storeId=<id>
 * Raw bytes captured by courier-manager/webhook-raw-body.ts (paths
 * registered there). HMAC verified fail-closed against the store's
 * BYO secret; delivery claimed once (StoreWebhookDelivery); order
 * events enqueue ORDER_INGEST for that external order (ack-fast,
 * sink dedupes again on the unique pair). Product/delete events are
 * logged and acked — EcoMate orders are never deleted by a provider.
 */
import { Controller, Headers, Logger, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { RateLimitPolicy } from '../common/rate-limit/rate-limit-policy.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { StoresService } from './stores.service';
import { StoreDataService } from './store-data.service';
import { StoreSyncService } from './sync/store-sync.service';
import { StoreSyncLogger } from './sync/store-sync-logger';
import { ShopifyAdapterService } from './providers/shopify/shopify-adapter.service';
import { ShopifyClientService } from './providers/shopify/shopify-client.service';
import { shopifyConfigFromStore } from './providers/shopify/shopify-config';
import { wooSettingsFromStore } from './providers/woocommerce/woo-settings';
import { verifyWooWebhook } from './providers/woocommerce/woo-webhook';

const rawOf = (req: any): Buffer =>
  Buffer.isBuffer(req?.rawBody) ? req.rawBody
    : typeof req?.rawBody === 'string' ? Buffer.from(req.rawBody, 'utf8')
    : Buffer.alloc(0);

@Controller('sales-channels')
export class StoreWebhooksController {
  private readonly logger = new Logger(StoreWebhooksController.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly stores: StoresService,
    private readonly data: StoreDataService,
    private readonly sync: StoreSyncService,
    private readonly syncLog: StoreSyncLogger,
  ) {}
  private get db(): any { return this.prisma as any; }

  private async resolveStore(kind: string, storeId?: string, domain?: string) {
    if (storeId) {
      const store = await this.db.externalStore.findFirst({ where: { id: storeId, kind } });
      if (store) return store;
    }
    if (domain) {
      return this.db.externalStore.findFirst({
        where: { kind, domainNormalised: domain.toLowerCase() },
      });
    }
    return null;
  }

  private async handleOrderEvent(store: any, topic: string | undefined, externalOrderId: string | null) {
    if (store.status === 'DISCONNECTED') return { ok: true, dropped: 'disconnected' };
    const isOrder = !!topic && (topic.startsWith('orders/') || topic.startsWith('order.'));
    if (!isOrder || !externalOrderId) {
      await this.syncLog.log({ storeId: store.id, scope: 'ORDER_INGEST', message: `Webhook ${topic ?? 'unknown'} acked (no ingest)` });
      return { ok: true, acked: topic ?? null };
    }
    if (topic === 'orders/delete' || topic === 'order.deleted') {
      await this.syncLog.log({ storeId: store.id, scope: 'ORDER_INGEST', level: 'warn', message: `Provider deleted order ${externalOrderId}; EcoMate order retained` });
      return { ok: true, acked: topic };
    }
    try {
      const r = await this.sync.trigger(store.id, 'ORDER_INGEST', 'WEBHOOK', undefined, { externalOrderId });
      return { ok: true, queued: r.queued };
    } catch (err) {
      // Unlicensed/disabled store: ack-drop so provider stops retrying;
      // reconcile after re-licence re-ingests idempotently.
      this.logger.warn(`webhook ingest dropped store=${store.id}: ${(err as Error).message}`);
      return { ok: true, dropped: 'not_accepted' };
    }
  }

  @Public()
  @RateLimitPolicy('api')
  @Post('shopify/webhook')
  async shopify(@Query('storeId') storeId: string | undefined, @Headers() headers: any, @Req() req: any) {
    const raw = rawOf(req);
    const shop = headers['x-shopify-shop-domain'];
    const store = await this.resolveStore('SHOPIFY', storeId, shop);
    if (!store) throw new UnauthorizedException('Unknown store');
    const credentials = await this.stores.loadSecrets(store.id).catch(() => null);
    if (!credentials) throw new UnauthorizedException('Store not configured');
    const config = shopifyConfigFromStore(store, credentials);
    const ops = new ShopifyAdapterService(new ShopifyClientService(config), config);
    const verdict = await ops.verifyWebhook(headers, raw);
    if (!verdict.valid) throw new UnauthorizedException(`Invalid webhook: ${verdict.reason}`);
    const claimed = await this.data.claimDelivery(store.id, verdict.deliveryId!, verdict.topic);
    if (!claimed) return { ok: true, duplicate: true };
    let payload: any = {};
    try { payload = JSON.parse(raw.toString('utf8')); } catch { /* ack below */ }
    return this.handleOrderEvent(store, verdict.topic, payload?.id ? String(payload.id) : null);
  }

  @Public()
  @RateLimitPolicy('api')
  @Post('woocommerce/webhook')
  async woocommerce(@Query('storeId') storeId: string | undefined, @Headers() headers: any, @Req() req: any) {
    const raw = rawOf(req);
    const source = headers['x-wc-webhook-source'];
    let domain: string | undefined;
    try { domain = source ? new URL(source).host : undefined; } catch { domain = undefined; }
    const store = await this.resolveStore('WOOCOMMERCE', storeId, domain);
    if (!store) throw new UnauthorizedException('Unknown store');
    const credentials = await this.stores.loadSecrets(store.id).catch(() => null);
    if (!credentials) throw new UnauthorizedException('Store not configured');
    const settings = wooSettingsFromStore(store, credentials);
    const verdict = verifyWooWebhook(settings, headers, raw);
    if (verdict.reason === 'ping') return { ok: true, ping: true };
    if (!verdict.valid) throw new UnauthorizedException(`Invalid webhook: ${verdict.reason}`);
    if (verdict.deliveryId) {
      const claimed = await this.data.claimDelivery(store.id, verdict.deliveryId, verdict.topic);
      if (!claimed) return { ok: true, duplicate: true };
    }
    let payload: any = {};
    try { payload = JSON.parse(raw.toString('utf8')); } catch { /* ack below */ }
    return this.handleOrderEvent(store, verdict.topic, payload?.id ? String(payload.id) : null);
  }
}
