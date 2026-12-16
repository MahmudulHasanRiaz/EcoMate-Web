/**
 * Provider webhooks (Phase 6 WS-B), BYO single-tenant:
 *   GET/POST /api/inbox/webhooks/meta      (Messenger + Instagram)
 *   GET/POST /api/inbox/webhooks/whatsapp
 * Public + signature-verified. Fail-closed: without the client's own
 * Meta app secret / verify token configured, verification and event
 * POSTs are rejected (401) — never accept-and-ignore unsigned data.
 * After a valid signature, events for a disabled/unconfigured or
 * unknown account are acked 200 and dropped (stops Meta retries, no
 * oracle). Raw body comes from WebhookRawBodyCapture
 * (courier-manager/webhook-raw-body.ts, /api/inbox/webhooks/ added).
 */
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import {
  INBOX_CORE_INGEST,
  WebhookDedupeCache,
  type InboxCoreIngest,
} from './channel-contract';
import {
  channelReadiness,
  InboxChannelSettingsService,
} from './inbox-channel-settings.service';
import { verifyHubToken, verifyMetaSignature } from './meta-signature';
import {
  parseMetaMessagingPayload,
  parseWhatsAppPayload,
  type ParsedWebhookEvent,
} from './meta-payload.parser';

function accountIdOf(e: ParsedWebhookEvent): string {
  return e.kind === 'message'
    ? e.event.externalAccountId
    : ((e as { externalAccountId?: string }).externalAccountId ?? '');
}

@Controller('inbox/webhooks')
export class InboxWebhooksController {
  private readonly dedupe = new WebhookDedupeCache();

  constructor(
    private readonly settings: InboxChannelSettingsService,
    @Optional()
    @Inject(INBOX_CORE_INGEST)
    private readonly core: InboxCoreIngest | null,
  ) {}

  @Public()
  @Get('meta')
  async verifyMeta(@Query() q: Record<string, string>, @Res() res: any) {
    return this.verifyHub(q, res);
  }

  @Public()
  @Get('whatsapp')
  async verifyWhatsApp(@Query() q: Record<string, string>, @Res() res: any) {
    return this.verifyHub(q, res);
  }

  private async verifyHub(q: Record<string, string>, res: any) {
    const apps = await this.settings.getApps();
    const ok =
      q['hub.mode'] === 'subscribe' &&
      verifyHubToken(apps.meta.verifyToken, q['hub.verify_token']);
    if (!ok) throw new UnauthorizedException('Webhook verification failed');
    return res.status(200).send(q['hub.challenge'] ?? '');
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('meta')
  async metaEvents(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() req: any,
    @Body() body: unknown,
  ) {
    const apps = await this.settings.getApps();
    this.assertSignature(headers, req, apps.meta.appSecret);
    const { channel, events } = parseMetaMessagingPayload(body);
    if (!channelReadiness(apps, channel).configured) {
      return { received: true, ignored: 'channel_not_configured' };
    }
    const knownAccounts =
      channel === 'INSTAGRAM'
        ? new Set([apps.instagram.igAccountId])
        : new Set(apps.messenger.pages.map((p) => p.pageId));
    await this.dispatch(
      events.filter(
        (e) => e.kind === 'status' || knownAccounts.has(accountIdOf(e)),
      ),
    );
    return { received: true };
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('whatsapp')
  async whatsappEvents(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() req: any,
    @Body() body: unknown,
  ) {
    const apps = await this.settings.getApps();
    this.assertSignature(headers, req, apps.meta.appSecret);
    if (!channelReadiness(apps, 'WHATSAPP').configured) {
      return { received: true, ignored: 'channel_not_configured' };
    }
    const { events } = parseWhatsAppPayload(body);
    await this.dispatch(
      events.filter(
        (e) =>
          e.kind === 'status' || accountIdOf(e) === apps.whatsapp.phoneNumberId,
      ),
    );
    return { received: true };
  }

  private assertSignature(
    headers: Record<string, string | string[] | undefined>,
    req: any,
    appSecret: string | null,
  ) {
    const raw = req?.rawBody as Buffer | string | undefined;
    if (!verifyMetaSignature(raw, appSecret, headers['x-hub-signature-256'])) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
  }

  private async dispatch(events: ParsedWebhookEvent[]) {
    if (!this.core) return; // WS-A binding pending; ack to stop retries.
    for (const e of events) {
      if (e.kind === 'message') {
        if (!e.event.externalMessageId) continue;
        if (this.dedupe.checkAndRecord(e.event.providerEventId)) continue;
        try {
          await this.core.ingestInbound(e.event);
        } catch (err) {
          // Transient failure: forget the dedupe record and rethrow so
          // Meta redelivers (500) instead of the message being lost.
          this.dedupe.forget(e.event.providerEventId);
          throw err;
        }
      } else if (e.kind === 'status') {
        await this.core.ingestStatus?.(
          e.channel,
          e.externalMessageId,
          e.status,
          e.error,
        );
      } else if (e.kind === 'reaction') {
        await this.core.ingestReaction?.(e);
      } else if (e.kind === 'read') {
        await this.core.ingestReadWatermark?.(e);
      }
    }
  }
}
