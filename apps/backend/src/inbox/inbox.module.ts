import { Module } from '@nestjs/common';
import { ChannelAdaptersService } from './channels/channel-adapters.service';
import {
  ChannelWindowClosedError,
  INBOX_CORE_INGEST,
} from './channels/channel-contract';
import { InboxChannelSettingsService } from './channels/inbox-channel-settings.service';
import { InboxChannelsModule } from './channels/inbox-channels.module';
import { INBOX_CHANNELS } from './inbox.constants';
import { InboxController } from './inbox.controller';
import { InboxCoreIngestAdapter } from './inbox-core-ingest.adapter';
import { InboxEventsService } from './inbox-events.service';
import { InboxRealtimeGateway } from './inbox-realtime.gateway';
import { InboxService } from './inbox.service';
import { InboxSettingsService } from './inbox-settings.service';
import { INBOX_CHANNEL_ADAPTERS, type InboxChannelAdapter } from './inbox.types';
import { InboxWebsiteController } from './inbox-website.controller';
import { InboxWebsiteService } from './inbox-website.service';

/**
 * Unified Inbox module (Phase 6 integration of WS-A core + WS-B
 * channels). PrismaService + FeatureFlagsService are global.
 *  - INBOX_CORE_INGEST: WS-B webhooks -> InboxCoreIngestAdapter -> core
 *    (unlicensed channel ack-drops, other failures rethrow for Meta
 *    redelivery).
 *  - INBOX_CHANNEL_ADAPTERS: core outbound -> WS-B ChannelAdaptersService
 *    send(), mapping the core OutboundMessage onto WS-B's
 *    OutboundSendInput (recipient, 24h-window lastInboundAt, staff
 *    HUMAN_AGENT tag, WhatsApp default-template fallback).
 * The unified GET/PUT /inbox/settings lives in InboxChannelsModule's
 * controller (core settings + BYO config in one merged shape).
 */
@Module({
  imports: [InboxChannelsModule],
  controllers: [InboxController, InboxWebsiteController],
  providers: [
    InboxService,
    InboxWebsiteService,
    InboxSettingsService,
    InboxEventsService,
    InboxRealtimeGateway,
    InboxCoreIngestAdapter,
    { provide: INBOX_CORE_INGEST, useExisting: InboxCoreIngestAdapter },
    {
      provide: INBOX_CHANNEL_ADAPTERS,
      inject: [ChannelAdaptersService, InboxChannelSettingsService],
      useFactory: (
        adapters: ChannelAdaptersService,
        channelSettings: InboxChannelSettingsService,
      ): InboxChannelAdapter[] =>
        INBOX_CHANNELS.filter((c) => c !== 'WEBSITE').map((channel) => ({
          channel,
          sendOutbound: async (message) => {
            const input = {
              channel,
              recipientId:
                message.contactExternalId ?? message.externalThreadId,
              externalAccountId: message.externalAccountId,
              text: message.body,
              replyToExternalMessageId: message.replyToExternalMessageId,
              lastInboundAt: message.lastInboundAt,
              // Staff manual reply: HUMAN_AGENT tag path (<=7d) for
              // Messenger/Instagram outside the 24h window.
              humanAgent: true,
            };
            try {
              const result = await adapters.send(input);
              return { externalMessageId: result.externalMessageId || undefined };
            } catch (err) {
              // WhatsApp outside the 24h window: one retry with the
              // client's configured default template (body as {{1}}).
              if (
                channel === 'WHATSAPP' &&
                err instanceof ChannelWindowClosedError &&
                err.templateFallback?.defaultTemplateName
              ) {
                const apps = await channelSettings.getApps();
                const result = await adapters.send({
                  ...input,
                  template: {
                    name: err.templateFallback.defaultTemplateName,
                    languageCode:
                      err.templateFallback.defaultTemplateLanguage ??
                      apps.whatsapp.defaultTemplateLanguage ??
                      'en',
                    bodyParameters: [message.body],
                  },
                });
                return {
                  externalMessageId: result.externalMessageId || undefined,
                };
              }
              throw err;
            }
          },
        })),
    },
  ],
  exports: [InboxService, InboxSettingsService, InboxEventsService],
})
export class InboxModule {}
