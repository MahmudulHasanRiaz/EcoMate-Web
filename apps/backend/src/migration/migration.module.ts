import {
  Injectable,
  MiddlewareConsumer,
  Module,
  NestMiddleware,
  NestModule,
  OnModuleInit,
} from '@nestjs/common';
import { BullModule, Processor, WorkerHost } from '@nestjs/bullmq';
import { HttpAdapterHost } from '@nestjs/core';
import { Job } from 'bullmq';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { PrismaModule } from '../prisma/prisma.module';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';
import { processorsEnabled } from '../common/worker-mode';
import {
  MigrationAdminController,
  MigrationPeerController,
} from './migration.controller';
import { MIGRATION_QUEUE, MigrationService } from './migration.service';

/**
 * Raw chunk uploads (§8.4): Fastify's global bodyLimit is 2 MiB;
 * register an octet-stream parser with its own 16 MiB cap so 8 MiB
 * chunks pass. Module-scoped, no main.ts change (attendance pattern).
 */
@Injectable()
export class OctetStreamBodyParser implements OnModuleInit {
  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  onModuleInit() {
    const instance = (this.httpAdapterHost.httpAdapter as any)?.getInstance?.();
    if (!instance || instance.hasContentTypeParser('application/octet-stream')) return;
    instance.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: 16 * 1024 * 1024 },
      (_req: unknown, body: Buffer, done: (err: Error | null, body?: Buffer) => void) =>
        done(null, body),
    );
  }
}

/**
 * Cutover write-freeze (§9.6): while a source session is in
 * CUTOVER_FREEZE, non-GET requests outside /api/migration are
 * rejected with a maintenance response. Reads continue. Fail-open
 * on any error — a freeze-check bug must never take the store down;
 * the freeze itself has a 30-minute hard timeout in the service.
 */
@Injectable()
export class MigrationFreezeMiddleware implements NestMiddleware {
  private cache: { at: number; frozen: boolean } = { at: 0, frozen: false };

  constructor(private readonly migration: MigrationService) {}

  async use(req: FastifyRequest, res: FastifyReply, next: () => void): Promise<void> {
    const method = req.method.toUpperCase();
    const url = req.url || '';
    if (
      method === 'GET' ||
      method === 'HEAD' ||
      method === 'OPTIONS' ||
      url.startsWith('/api/migration/')
    ) {
      return next();
    }
    try {
      if (Date.now() - this.cache.at > 3000) {
        this.cache = { at: Date.now(), frozen: await this.migration.activeFreeze() };
      }
    } catch {
      return next();
    }
    if (!this.cache.frozen) return next();
    res.code(503).send({
      error: {
        code: 'MIG_E_CUTOVER_FREEZE',
        message: 'Store is briefly frozen for migration cutover. Please retry in a few minutes.',
        retryable: true,
        details: {},
      },
    });
  }
}

@Processor(MIGRATION_QUEUE)
export class MigrationJobProcessor extends WorkerHost {
  constructor(private readonly migration: MigrationService) {
    super();
  }

  async process(job: Job<{ sessionId?: string; importId?: string }>): Promise<void> {
    switch (job.name) {
      case 'export-file':
        return this.migration.runExportFile(job.data.sessionId!);
      case 'package-live':
        return this.migration.runPackageLive(job.data.sessionId!);
      case 'apply-import':
        return this.migration.runApplyImport(job.data.importId!);
      case 'live-pull':
        return this.migration.runLivePull(job.data.sessionId!);
      case 'rollback':
        return this.migration.runRollback(job.data);
      default:
        throw new Error(`Unknown migration job ${job.name}`);
    }
  }
}

@Module({
  imports: [
    PrismaModule,
    ActivityLogsModule,
    BullModule.registerQueue({ name: MIGRATION_QUEUE }),
  ],
  controllers: [MigrationAdminController, MigrationPeerController],
  providers: [
    MigrationService,
    OctetStreamBodyParser,
    MigrationFreezeMiddleware,
    ...(processorsEnabled() ? [MigrationJobProcessor] : []),
  ],
  exports: [MigrationService],
})
export class MigrationModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(MigrationFreezeMiddleware).forRoutes('*');
  }
}
