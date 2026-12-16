import { Controller, Get, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Public } from '../common/decorators/public.decorator';
import { StorageService } from '../storage/storage.service';

/**
 * Signed file delivery (Phase 4 M16).
 *
 * GET /api/files?key=<storage key>[&exp=<unix>&sig=<hmac>]
 *
 * - R2 (client BYO bucket): 302 to a fresh SigV4 presigned GET.
 * - local: streams bytes with the key's content type.
 *
 * Rules live in StorageService.resolveFileDelivery /
 * storage-keys.ts canServeMediaFile(): valid HMAC serves any key;
 * ordinary media serves by its unguessable capability URL;
 * sensitive prefixes (backups/private/courier-settlement) need a
 * signature. Denied and missing are both 404 (no oracle).
 *
 * @Public by design — signature/capability IS the authorization,
 * exactly like a presigned S3 URL. Deliberately NOT licence-gated:
 * storefront images must never break because a licence changed
 * (Boss Q-L6 storefront never dies). Legacy /uploads static
 * serving stays for pre-Phase-4 persisted URLs.
 */
@Controller('files')
export class MediaFileController {
  constructor(private readonly storage: StorageService) {}

  @Public()
  @Get()
  async serve(
    @Query('key') key: string | undefined,
    @Query('exp') exp: string | undefined,
    @Query('sig') sig: string | undefined,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const result = await this.storage.resolveFileDelivery({ key, exp, sig });
    if (result.kind === 'redirect') {
      reply.header('Cache-Control', 'private, no-store');
      reply.redirect(result.redirectUrl, 302);
      return;
    }
    reply
      .header('Content-Type', result.contentType)
      .header('Content-Security-Policy', 'sandbox')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cross-Origin-Resource-Policy', 'cross-origin')
      .header('Cache-Control', 'private, max-age=900');
    await reply.send(result.stream);
  }
}
