/**
 * Periodic reconcile scheduler skeleton. Opt-in only
 * (STORE_SYNC_SCHEDULER_ENABLED=true) and scheduler-process only
 * (schedulersEnabled(): WORKER_MODE all|api, never worker — Phase 6
 * contract). Interval timer, unref'd so it never holds the process
 * open; each tick enqueues RECONCILE runs through StoreSyncService,
 * which re-checks licence/adapter/credentials per store.
 */
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { schedulersEnabled } from '../../common/worker-mode';
import {
  storeSyncSchedulerEnabled,
  storeSyncSchedulerIntervalMs,
} from '../store-flags';
import { StoreSyncService } from './store-sync.service';

@Injectable()
export class StoreSyncScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StoreSyncScheduler.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly sync: StoreSyncService) {}

  onModuleInit(): void {
    if (!schedulersEnabled() || !storeSyncSchedulerEnabled()) return;
    const intervalMs = storeSyncSchedulerIntervalMs();
    this.timer = setInterval(() => {
      void this.sync
        .enqueueScheduledReconciles()
        .then((n) => {
          if (n > 0) this.logger.log(`scheduled reconciles queued: ${n}`);
        })
        .catch((err) =>
          this.logger.warn(`scheduled reconcile tick failed: ${(err as Error).message}`),
        );
    }, intervalMs);
    this.timer.unref();
    this.logger.log(`store sync scheduler on (every ${intervalMs}ms)`);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
