import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createReadStream } from 'fs';
import { Roles } from '../common/decorators/roles.decorator';
import { Public } from '../common/decorators/public.decorator';
import { RequiresFeature } from '@ecomate/feature-flags';
import { MigrationService, type Actor } from './migration.service';
import { migError } from './migration.errors';

/**
 * Admin endpoints (§8.3 source + §8.4 imports + UI aggregate).
 * Base /api/migration/v1 (global prefix api). Super Admin only +
 * `migration` feature flag on every admin route (§2.2/§2.3).
 */
@Controller('migration/v1')
@Roles('superadmin')
@RequiresFeature('migration')
export class MigrationAdminController {
  constructor(private readonly migration: MigrationService) {}

  private actor(req: FastifyRequest): Actor {
    return (req as any).user as Actor;
  }

  @Get('status')
  status() {
    return this.migration.status();
  }

  // ---- source sessions (§8.3)
  @Post('sessions')
  createSession(@Req() req: FastifyRequest, @Body() body: any) {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
    const origin = `${proto}://${req.headers.host}`;
    return this.migration.createSession(this.actor(req), body ?? {}, origin);
  }

  @Get('sessions/:id')
  getSession(@Param('id') id: string) {
    return this.migration.getSession(id);
  }

  @Post('sessions/:id/extend')
  extend(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.migration.extendSession(this.actor(req), id, body?.add_hours);
  }

  @Post('sessions/:id/revoke')
  revoke(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.migration.revokeSession(this.actor(req), id);
  }

  @Post('sessions/:id/approve-cutover')
  approveCutover(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.migration.approveCutover(this.actor(req), id, body?.password);
  }

  // No admin POST sessions/:id/abort: Fastify rejects duplicate
  // method+path at boot, and the peer controller owns that route
  // (spec §8.3, session-token auth). Admin cancel = revoke above.

  // ---- file export (degenerate source session, §5.1)
  @Post('exports')
  createExport(@Req() req: FastifyRequest, @Body() body: any) {
    return this.migration.createFileExport(this.actor(req), body ?? {});
  }

  @Get('exports/:id/download')
  async download(
    @Param('id') id: string,
    @Headers('range') range: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const info = await this.migration.downloadInfo(id);
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Disposition', `attachment; filename="${info.filename}"`);
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Accept-Ranges', 'bytes');
    let start = 0;
    let end = info.size - 1;
    if (range) {
      const match = range.match(/bytes=(\d*)-(\d*)/);
      if (match) {
        start = match[1] ? Number(match[1]) : 0;
        end = match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
        reply.code(206);
        reply.header('Content-Range', `bytes ${start}-${end}/${info.size}`);
      }
    }
    reply.header('Content-Length', String(end - start + 1));
    return reply.send(createReadStream(info.path, { start, end }));
  }

  // ---- target: live connect + jobs
  @Post('connect')
  connect(@Req() req: FastifyRequest, @Body() body: any) {
    return this.migration.connect(this.actor(req), body ?? {});
  }

  @Post('jobs/:id/resume')
  resume(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.migration.resumeJob(this.actor(req), id);
  }

  @Post('jobs/:id/rollback')
  rollback(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.migration.rollbackJob(this.actor(req), id, body ?? {});
  }

  @Get('jobs/:id/redirect-map')
  redirectMap(@Param('id') id: string) {
    return this.migration.redirectMap(id);
  }

  @Get('jobs/:id/checklist')
  checklist(@Param('id') id: string) {
    return this.migration.checklist(id);
  }

  @Get('jobs/:id')
  getJob(@Param('id') id: string) {
    return this.migration.getJob(id);
  }

  @Post('jobs/:id/cancel')
  cancelJob(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.migration.cancelJob(this.actor(req), id);
  }

  @Post('jobs/:id/cutover')
  requestCutover(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.migration.requestCutover(this.actor(req), id, body?.password);
  }

  @Post('jobs/:id/checklist/:key/complete')
  checklistComplete(@Req() req: FastifyRequest, @Param('id') id: string, @Param('key') key: string) {
    return this.migration.checklistItem(this.actor(req), id, key, 'complete');
  }

  @Post('jobs/:id/checklist/:key/dismiss')
  checklistDismiss(@Req() req: FastifyRequest, @Param('id') id: string, @Param('key') key: string) {
    return this.migration.checklistItem(this.actor(req), id, key, 'dismiss');
  }

  // ---- target imports (§8.4)
  @Post('imports')
  createImport(@Req() req: FastifyRequest, @Body() body: any) {
    return this.migration.createImport(this.actor(req), body ?? {});
  }

  @Get('imports/:id')
  getImport(@Param('id') id: string) {
    return this.migration.getImport(id);
  }

  @Put('imports/:id/chunks/:index')
  putChunk(
    @Param('id') id: string,
    @Param('index') index: string,
    @Headers('x-chunk-sha256') chunkSha256: string | undefined,
    @Body() body: Buffer,
  ) {
    if (!Buffer.isBuffer(body)) {
      throw migError.sessionState('Chunk body must be raw bytes (application/octet-stream)');
    }
    return this.migration.putChunk(id, Number(index), body, chunkSha256);
  }

  @Post('imports/:id/finalize')
  finalize(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.migration.finalizeImport(this.actor(req), id, body ?? {});
  }

  @Post('imports/:id/apply')
  apply(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.migration.applyImport(this.actor(req), id, body ?? {});
  }

  @Delete('imports/:id')
  deleteImport(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.migration.deleteImport(this.actor(req), id);
  }
}

/**
 * Peer endpoints (§8.3): @Public at the guard layer, authenticated by
 * migration code (claim) or access token + Ed25519 request signature.
 * No feature decorator: flag is checked in-service at claim/cutover
 * (§2.2), and in-flight transfer finishes if locked mid-transfer.
 */
@Controller('migration/v1/sessions')
@Public()
export class MigrationPeerController {
  constructor(private readonly migration: MigrationService) {}

  private ip(req: FastifyRequest): string {
    return req.ip || 'unknown';
  }

  @Post('claim-by-code')
  claimByCode(@Req() req: FastifyRequest, @Body() body: any) {
    return this.migration.claimByCode(this.ip(req), body ?? {});
  }

  @Post(':id/claim')
  claim(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.migration.claim(id, this.ip(req), body ?? {});
  }

  private async auth(req: FastifyRequest, id: string, body: any) {
    const rawBody = body && Object.keys(body).length ? JSON.stringify(body) : '';
    return this.migration.authenticatePeer(
      id,
      req.method,
      req.url,
      req.headers as Record<string, string | string[] | undefined>,
      rawBody,
    );
  }

  @Get(':id/peer')
  async peerGet(@Req() req: FastifyRequest, @Param('id') id: string) {
    const s = await this.auth(req, id, null);
    return {
      id: s.id,
      migration_id: s.migrationId,
      state: s.state,
      mode: s.mode,
      expires_at: s.expiresAt,
      progress: s.progress,
    };
  }

  @Post(':id/refresh')
  async refresh(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    const s = await this.auth(req, id, body ?? {});
    return this.migration.refreshToken(s);
  }

  @Get(':id/manifest')
  async manifest(@Req() req: FastifyRequest, @Param('id') id: string, @Res() reply: FastifyReply) {
    const s = await this.auth(req, id, null);
    const bytes = await this.migration.manifestBytes(s);
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Length', String(bytes.length));
    return reply.send(bytes);
  }

  @Get(':id/frames')
  async frames(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Query('from_seq') fromSeq: string,
    @Query('count') count: string,
    @Res() reply: FastifyReply,
  ) {
    const s = await this.auth(req, id, null);
    const bytes = await this.migration.framesBytes(s, Number(fromSeq || 0), Number(count || 64));
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Length', String(bytes.length));
    return reply.send(bytes);
  }

  @Get(':id/trailer')
  async trailer(@Req() req: FastifyRequest, @Param('id') id: string, @Res() reply: FastifyReply) {
    const s = await this.auth(req, id, null);
    const bytes = await this.migration.trailerBytes(s);
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Length', String(bytes.length));
    return reply.send(bytes);
  }

  @Get(':id/delta')
  async delta(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Query('since') since: string,
    @Query('limit') limit: string,
  ) {
    const s = await this.auth(req, id, null);
    return this.migration.delta(s, Number(since || 0), Number(limit || 500));
  }

  @Post(':id/ack')
  async ack(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    const s = await this.auth(req, id, body ?? {});
    return this.migration.ack(s, Number(body?.applied_watermark ?? 0));
  }

  @Post(':id/cutover')
  async cutover(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    const s = await this.auth(req, id, body ?? {});
    return this.migration.peerCutover(s);
  }

  @Post(':id/complete')
  async complete(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    const s = await this.auth(req, id, body ?? {});
    return this.migration.peerComplete(s, body?.final_watermark);
  }

  @Post(':id/abort')
  async abort(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    const s = await this.auth(req, id, body ?? {});
    return this.migration.peerAbort(s);
  }
}
