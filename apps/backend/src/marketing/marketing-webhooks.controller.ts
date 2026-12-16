import {
  Controller,
  Get,
  Post,
  Query,
  Headers,
  Body,
  Req,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import { Public } from '../common/decorators/public.decorator';
import { RateLimitPolicy } from '../common/rate-limit/rate-limit-policy.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { enqueueMarketingSync } from './marketing-sync.processor';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { MARKETING_QUEUE } from './marketing.constants';
import { MarketingOAuthAppsService } from './oauth/marketing-oauth-apps.service';

function timingSafeEqualText(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Meta Graph webhook: `hub.mode=subscribe` verification (echo) + purchase
 * event delivery. Events are stored raw (MarketingRawPayload) and enqueue an
 * insights refresh so ROAS data stays current.
 *
 * SECURITY (2026-12-09 audit, ported Phase 4 WS-B): delivery
 * verification FAILS CLOSED. The previous shape verified only
 * `if (appSecret?.value)` — and nothing ever wrote that setting, so
 * every delivery was accepted unauthenticated. The HMAC also ran
 * over `JSON.stringify(parsedBody)`, not the bytes Meta signed.
 * Verification now runs over the captured raw body
 * (courier-manager/webhook-raw-body.ts covers this route) with a
 * constant-time compare, keyed by the client's OWN Meta app secret
 * from the BYO settings (legacy webhook settings honoured until the
 * first BYO save migrates them). No BYO secret = 401; hourly/manual
 * sync still keeps spend current, so nothing is lost.
 */
@Controller('marketing/webhooks')
export class MarketingWebhooksController {
  private readonly logger = new Logger(MarketingWebhooksController.name);

  constructor(
    private prisma: PrismaService,
    @InjectQueue(MARKETING_QUEUE) private queue: Queue,
    private oauthApps: MarketingOAuthAppsService,
  ) {}

  @Public()
  @Get('meta')
  async verify(
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') token?: string,
    @Query('hub.challenge') challenge?: string,
  ) {
    const apps = await this.oauthApps.getApps();
    const expectedToken = apps.facebook.webhookVerifyToken;
    if (
      mode === 'subscribe' &&
      expectedToken &&
      token &&
      timingSafeEqualText(token, expectedToken)
    ) {
      return challenge;
    }
    throw new ConflictException('Verification failed');
  }

  @Public()
  @RateLimitPolicy('api')
  @Post('meta')
  async event(
    @Body() payload: any,
    @Headers('x-hub-signature-256') signature?: string,
    @Req() req?: any,
  ) {
    const apps = await this.oauthApps.getApps();
    const appSecret = apps.facebook.appSecret;

    // Raw-body capture stores a utf8 string (webhook-raw-body.ts);
    // accept a Buffer too so either capture shape verifies.
    const raw: Buffer | undefined = Buffer.isBuffer(req?.rawBody)
      ? req.rawBody
      : typeof req?.rawBody === 'string'
        ? Buffer.from(req.rawBody, 'utf8')
        : undefined;
    const provided =
      typeof signature === 'string' && signature.startsWith('sha256=')
        ? signature.slice('sha256='.length)
        : '';
    const expected = appSecret
      ? createHmac('sha256', appSecret)
          .update(raw ?? Buffer.alloc(0))
          .digest('hex')
      : '';
    if (
      !appSecret ||
      !raw ||
      !provided ||
      !timingSafeEqualText(provided.toLowerCase(), expected)
    ) {
      throw new UnauthorizedException('Invalid signature');
    }

    await this.prisma.marketingRawPayload.create({
      data: {
        provider: 'facebook',
        endpoint: 'webhook',
        objectType: payload?.object ?? 'unknown',
        objectId: typeof payload?.id === 'string' ? payload.id : null,
        payloadJson: payload as any,
      },
    });

    if (payload?.object === 'ad_account' || payload?.object === 'page') {
      await enqueueMarketingSync(this.queue as any, {
        type: 'sync-all',
        forceInsights: true,
      });
    }

    return { received: true };
  }
}
