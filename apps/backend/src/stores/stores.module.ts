import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { processorsEnabled } from '../common/worker-mode';
import { STORE_SYNC_QUEUE } from './store.constants';
import { StoresController } from './stores.controller';
import { StoreWebhooksController } from './store-webhooks.controller';
import { StoresService } from './stores.service';
import { StoreDataService } from './store-data.service';
import { StoreProductsService } from './store-products.service';
import { ExternalOrderSinkService } from './external-order-sink.service';
import { ProviderRegistryService } from './providers/provider-registry.service';
import { STORE_PROVIDER_ADAPTERS } from './providers/provider.contract';
import { ShopifyStoreAdapter } from './providers/shopify/shopify-store.adapter';
import { WooStoreAdapter } from './providers/woocommerce/woo-store.adapter';
import { StoreSyncService } from './sync/store-sync.service';
import { StoreSyncProcessor } from './sync/store-sync.processor';
import { StoreSyncScheduler } from './sync/store-sync.scheduler';
import { StoreSyncLogger } from './sync/store-sync-logger';

/**
 * Sales Channels / External Stores (Phase 7). Shopify + WooCommerce
 * adapters register on STORE_PROVIDER_ADAPTERS; CUSTOM has no adapter
 * yet and stays gracefully unconfigured. PrismaService,
 * EncryptionService and FeatureFlagsService are global.
 * Worker split: producer always; processor only when processorsEnabled().
 */
@Module({
  imports: [
    BullModule.registerQueue({
      name: STORE_SYNC_QUEUE,
      defaultJobOptions: { removeOnComplete: 100, removeOnFail: 100 },
    }),
  ],
  controllers: [StoresController, StoreWebhooksController],
  providers: [
    StoresService,
    StoreDataService,
    StoreProductsService,
    ExternalOrderSinkService,
    ProviderRegistryService,
    ShopifyStoreAdapter,
    WooStoreAdapter,
    {
      provide: STORE_PROVIDER_ADAPTERS,
      useFactory: (shopify: ShopifyStoreAdapter, woo: WooStoreAdapter) => [shopify, woo],
      inject: [ShopifyStoreAdapter, WooStoreAdapter],
    },
    StoreSyncService,
    StoreSyncLogger,
    StoreSyncScheduler,
    ...(processorsEnabled() ? [StoreSyncProcessor] : []),
  ],
  exports: [StoresService, StoreSyncService, ProviderRegistryService, StoreSyncLogger],
})
export class StoresModule {}
