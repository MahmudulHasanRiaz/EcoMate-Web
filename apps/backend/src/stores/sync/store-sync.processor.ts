/**
 * Store sync processor — registered only when processorsEnabled()
 * (WORKER_MODE all|worker; Phase 6 worker split). Drives the WS-B/C
 * adapter for one run row; core owns status transitions, counts,
 * lastSyncAt/lastError and logs. No adapter / no credentials at run
 * time (config removed after enqueue) closes SKIPPED, never FAILED.
 */
import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { STORE_SYNC_QUEUE } from '../store.constants';
import { scopeEnabled } from '../store-flags';
import { StoresService } from '../stores.service';
import { ProviderRegistryService } from '../providers/provider-registry.service';
import { StoreSyncLogger } from './store-sync-logger';
import type { StoreSyncJob } from './store-sync.service';
import { StoreDataService } from '../store-data.service';

@Processor(STORE_SYNC_QUEUE, { concurrency: 2 })
export class StoreSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(StoreSyncProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stores: StoresService,
    private readonly registry: ProviderRegistryService,
    private readonly syncLog: StoreSyncLogger,
    private readonly data: StoreDataService,
  ) {
    super();
  }

  private get db(): any {
    return this.prisma as any;
  }

  async process(job: Job<StoreSyncJob>): Promise<void> {
    const { runId, storeId, scope } = job.data;
    const run = await this.db.storeSyncRun.findUnique({ where: { id: runId } });
    if (!run || ['SUCCESS', 'PARTIAL', 'SKIPPED', 'CANCELLED'].includes(run.status)) {
      return; // already settled (retry after completion / manual cancel)
    }
    const store = await this.db.externalStore.findUnique({ where: { id: storeId } });
    const adapter = store ? this.registry.get(store.kind) : undefined;
    const credentials = store ? await this.stores.loadSecrets(storeId).catch(() => null) : null;

    const skipReason = !store
      ? 'store_missing'
      : store.status === 'DISCONNECTED'
        ? 'store_disconnected'
        : !scopeEnabled(scope)
          ? 'scope_disabled'
          : !adapter
            ? 'adapter_not_configured'
            : !credentials
              ? 'credentials_missing'
              : null;
    if (skipReason) {
      await this.db.storeSyncRun.update({
        where: { id: runId },
        data: { status: 'SKIPPED', finishedAt: new Date(), error: skipReason },
      });
      await this.syncLog.log({
        storeId,
        runId,
        level: 'warn',
        scope,
        message: `Sync skipped at run time: ${skipReason}`,
      });
      return;
    }

    await this.db.storeSyncRun.update({
      where: { id: runId },
      data: { status: 'RUNNING', startedAt: new Date(), error: null },
    });
    try {
      const counts = await adapter!.sync({
        store,
        scope,
        runId,
        productId: job.data.productId,
        externalOrderId: job.data.externalOrderId,
        credentials: credentials!,
        log: (level, message, detail) =>
          this.syncLog.log({ storeId, runId, level, scope, message, detail }),
      });
      const failed = counts.failed ?? 0;
      const status = failed > 0 ? 'PARTIAL' : 'SUCCESS';
      await this.db.storeSyncRun.update({
        where: { id: runId },
        data: {
          status,
          finishedAt: new Date(),
          totalCount: counts.total ?? 0,
          succeededCount: counts.succeeded ?? 0,
          skippedCount: counts.skipped ?? 0,
          failedCount: failed,
        },
      });
      await this.db.externalStore.update({
        where: { id: storeId },
        data: { lastSyncAt: new Date(), lastError: null },
      });
      if (status === 'PARTIAL') {
        await this.data.raiseIssue(storeId, 'sync_partial', 'sync_run', runId,
          `${scope} sync finished with ${failed} failure(s)`);
      }
      await this.syncLog.log({
        storeId,
        runId,
        scope,
        message: `Sync ${status.toLowerCase()} (${scope})`,
        detail: { ...counts },
      });
    } catch (err) {
      const message = (err as Error).message;
      const attempts = job.opts.attempts ?? 1;
      const finalAttempt = job.attemptsMade + 1 >= attempts;
      await this.db.storeSyncRun.update({
        where: { id: runId },
        data: finalAttempt
          ? { status: 'FAILED', finishedAt: new Date(), error: message }
          : { status: 'QUEUED', error: message },
      });
      if (finalAttempt) {
        await this.db.externalStore.update({
          where: { id: storeId },
          data: { lastError: message },
        });
        await this.data.raiseIssue(storeId, 'sync_failed', 'sync_run', runId,
          `${scope} sync failed: ${message}`);
      }
      await this.syncLog.log({
        storeId,
        runId,
        level: 'error',
        scope,
        message: `Sync failed${finalAttempt ? '' : ' (retrying)'}: ${message}`,
      });
      this.logger.warn(`store sync failed run=${runId}: ${message}`);
      throw err; // BullMQ retry/backoff owns the ladder
    }
  }
}
