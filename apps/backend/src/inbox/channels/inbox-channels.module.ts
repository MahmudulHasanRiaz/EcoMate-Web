/**
 * WS-B module slice. Integrator: import this into WS-A's InboxModule
 * (do not register twice) and bind INBOX_CORE_INGEST to WS-A's core
 * service, e.g.
 *   { provide: INBOX_CORE_INGEST, useExisting: InboxCoreService }
 * EncryptionService is provided per-module in ST (marketing pattern).
 */
import { Module } from '@nestjs/common';
import { EncryptionService } from '../../common/utils/encryption';
import { ChannelAdaptersService } from './channel-adapters.service';
import { InboxChannelSettingsController } from './inbox-channel-settings.controller';
import { InboxChannelSettingsService } from './inbox-channel-settings.service';
import { InboxWebhooksController } from './inbox-webhooks.controller';
import { InboxSettingsService } from '../inbox-settings.service';

@Module({
  controllers: [InboxChannelSettingsController, InboxWebhooksController],
  providers: [
    InboxChannelSettingsService,
    ChannelAdaptersService,
    EncryptionService,
    // Core (non-secret) settings for the unified /inbox/settings route.
    // Provided here as well as in InboxModule: stateless over Prisma, so
    // the duplicate instance cannot drift; avoids a module cycle.
    InboxSettingsService,
  ],
  exports: [InboxChannelSettingsService, ChannelAdaptersService],
})
export class InboxChannelsModule {}
