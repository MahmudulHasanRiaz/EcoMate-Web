/**
 * Store sync queue producer + run/log reads (Phase 7 WS-A skeleton).
 *
 * Heavy work never runs in the HTTP request (MT BR-21): trigger creates
 * a StoreSyncRun (QUEUED) and enqueues `{ runId, storeId, scope }`;
 * StoreSyncProcessor drives the adapter. Unconfigured stores (no
 * adapter / no credentials / scope disabled) close SKIPPED with a log
 * line instead of queueing work that can only fail — config-gated
 * graceful, and the admin sees exactly why nothing ran.
 *
 * Queue registration is never worker-gated (API must enqueue);
 * processor registration is (WORKER_MODE=api leaves it to the worker
 * process) — Phase 6 worker-mode contract.
 */
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import {
  STORE_SYNC_QUEUE,
  isStoreSyncScope,
  storeSyncJobName,
  type StoreSyncScope,
  type StoreSyncTrigger,
} from '../store.constants';
import { scopeEnabled, storesEnabled } from '../store-flags';
import { StoresService } from '../stores.service';
import { ProviderRegistryService } from '../providers/provider-registry.service';
import { StoreSyncLogger } from './store-sync-logger';

export interface StoreSyncJob {
  runId: string;
  storeId: string;
  scope: StoreSyncScope;
  trigger: StoreSyncTrigger;
  productId?: string;
  externalOrderId?: string;
}

const page = (raw?: string, fallback = 1) => {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};
const limit = (raw?: string) => Math.min(page(raw, 20), 100);

@Injectable()
export class StoreSyncService {
  private readonly logger = new Logger(StoreSyncService.name);

  constructor(
    @InjectQueue(STORE_SYNC_QUEUE) private readonly queue: Queue,
    private readonly prisma: PrismaService,
    private readonly stores: StoresService,
    private readonly registry: ProviderRegistryService,
    private readonly syncLog: StoreSyncLogger,
  ) {}

  private get db(): any {
    return this.prisma as any;
  }

  async trigger(
    storeId: string,
    scope: StoreSyncScope = 'RECONCILE',
    trigger: StoreSyncTrigger = 'MANUAL',
    actorId?: string,
    opts: { productId?: string; externalOrderId?: string } = {},
  ) {
    this.stores.assertEnabled();
    if (!isStoreSyncScope(scope)) {
      throw new ConflictException(`Unknown sync scope: ${scope}`);
    }
    const store = await this.stores.mustFind(storeId, { licensed: true });
    if (store.status === 'DISCONNECTED') {
      throw new ConflictException('Store is disconnected; reconnect before syncing');
    }

    const run = await this.db.storeSyncRun.create({
      data: { storeId, scope, trigger, status: 'QUEUED', createdById: actorId ?? null },
    });

    const skipReason = !scopeEnabled(scope)
      ? 'scope_disabled'
      : !this.registry.has(store.kind)
        ? 'adapter_not_configured'
        : !(await this.stores.loadSecrets(storeId).catch(() => null))
          ? 'credentials_missing'
          : null;
    if (skipReason) {
      const skipped = await this.db.storeSyncRun.update({
        where: { id: run.id },
        data: { status: 'SKIPPED', finishedAt: new Date(), error: skipReason },
      });
      await this.syncLog.log({
        storeId,
        runId: run.id,
        level: 'warn',
        scope,
        message: `Sync skipped: ${skipReason}`,
      });
      return { queued: false, reason: skipReason, run: skipped };
    }

    try {
      await this.queue.add(
        storeSyncJobName(scope),
        { runId: run.id, storeId, scope, trigger, ...opts } satisfies StoreSyncJob,
        {
          jobId: run.id, // deterministic: one job per run row
          attempts: 3,
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: 100,
          removeOnFail: 100,
        },
      );
    } catch (err) {
      await this.db.storeSyncRun.update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          finishedAt: new Date(),
          error: `queue_unavailable: ${(err as Error).message}`,
        },
      });
      await this.syncLog.log({
        storeId,
        runId: run.id,
        level: 'error',
        scope,
        message: 'Sync queue unavailable; run marked FAILED',
      });
      throw new ServiceUnavailableException(
        `Sync queue unavailable (run ${run.id} recorded as FAILED)`,
      );
    }
    await this.syncLog.log({
      storeId,
      runId: run.id,
      scope,
      message: `Sync queued (${scope}, ${trigger})`,
    });
    return { queued: true, run };
  }

  async listRuns(storeId: string, query: { scope?: string; status?: string; page?: string; limit?: string }) {
    await this.stores.mustFind(storeId, { licensed: true });
    const where: Record<string, unknown> = { storeId };
    if (query.scope) where.scope = query.scope;
    if (query.status) where.status = query.status;
    const take = limit(query.limit);
    const skip = (page(query.page) - 1) * take;
    const [runs, total] = await Promise.all([
      this.db.storeSyncRun.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.db.storeSyncRun.count({ where }),
    ]);
    return { runs, total, page: page(query.page), limit: take };
  }

  async getRun(storeId: string, runId: string) {
    await this.stores.mustFind(storeId, { licensed: true });
    const run = await this.db.storeSyncRun.findFirst({ where: { id: runId, storeId } });
    if (!run) throw new NotFoundException(`Sync run ${runId} not found`);
    const logs = await this.db.storeSyncLog.findMany({
      where: { runId },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
    return { run, logs };
  }

  async listLogs(
    storeId: string,
    query: { runId?: string; level?: string; page?: string; limit?: string },
  ) {
    await this.stores.mustFind(storeId, { licensed: true });
    const where: Record<string, unknown> = { storeId };
    if (query.runId) where.runId = query.runId;
    if (query.level) where.level = query.level;
    const take = limit(query.limit);
    const skip = (page(query.page) - 1) * take;
    const [logs, total] = await Promise.all([
      this.db.storeSyncLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.db.storeSyncLog.count({ where }),
    ]);
    return { logs, total, page: page(query.page), limit: take };
  }

  /** Per-store sync status strip: latest run per scope + open counts. */
  async syncStatus(storeId: string) {
    const store = await this.stores.mustFind(storeId, { licensed: true });
    const latest = await this.db.storeSyncRun.findMany({
      where: { storeId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const latestByScope: Record<string, unknown> = {};
    for (const run of latest) {
      if (!latestByScope[run.scope]) latestByScope[run.scope] = run;
    }
    return {
      storeId,
      status: store.status,
      healthState: store.healthState,
      lastSyncAt: store.lastSyncAt,
      lastError: store.lastError,
      autoSyncEnabled: store.autoSyncEnabled,
      configured: this.registry.has(store.kind),
      latestByScope,
      queued: latest.filter((r: any) => r.status === 'QUEUED').length,
      running: latest.filter((r: any) => r.status === 'RUNNING').length,
    };
  }

  /** Sync every licensed, connected, configured store (admin sync-all). */
  async triggerAll(scope: StoreSyncScope, actorId?: string) {
    const kinds = this.stores.licensedKinds();
    const stores = kinds.length ? await this.db.externalStore.findMany({
      where: { kind: { in: kinds }, status: { not: 'DISCONNECTED' } }, select: { id: true },
    }) : [];
    const results: any[] = [];
    for (const s of stores) {
      try { results.push({ storeId: s.id, ...(await this.trigger(s.id, scope, 'MANUAL', actorId)) }); }
      catch (err) { results.push({ storeId: s.id, queued: false, reason: (err as Error).message }); }
    }
    return { scope, results };
  }

  /** Scheduler entry: reconcile every auto-sync CONNECTED licensed store. */
  async enqueueScheduledReconciles(): Promise<number> {
    if (!storesEnabled()) return 0;
    const kinds = this.stores.licensedKinds();
    if (!kinds.length) return 0;
    const stores = await this.db.externalStore.findMany({
      where: { kind: { in: kinds }, status: 'CONNECTED', autoSyncEnabled: true },
      select: { id: true },
    });
    let queued = 0;
    for (const store of stores) {
      try {
        const result = await this.trigger(store.id, 'RECONCILE', 'SCHEDULED');
        if (result.queued) queued += 1;
      } catch (err) {
        this.logger.warn(
          `scheduled reconcile failed store=${store.id}: ${(err as Error).message}`,
        );
      }
    }
    return queued;
  }
}
