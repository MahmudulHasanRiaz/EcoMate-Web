import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { resolveChannels } from './channels/channel-resolver';
import { deriveRecognition } from './recognition-dates';

/**
 * Phase 5 WS-A (P12) — automatic historical backfill (Q-S3: no manual step).
 *
 * On every boot this service drains the work set
 * `Order.analyticsBackfilledAt IS NULL` in bounded batches, deriving for
 * each historical row, with the SAME code the live writers use:
 * - salesChannelType / marketingChannel via ChannelResolver over the
 *   legacy provenance columns (+ attribution-snapshot utmSource);
 * - showroomId from the POS session FK when present, else a UNIQUE
 *   Warehouse(type='showroom') name match on the resolver candidate
 *   (ambiguous name => NULL, never a guess);
 * - exchange/RTN legs inherit the original order's dimensions;
 * - firstDeliveredAt / revenueDate / revenueDateSource via
 *   deriveRecognition(timeline, MAX(Dispatch.deliveredAt)).
 *
 * Idempotent + resumable by construction:
 * - the marker column distinguishes "not processed yet" from "processed,
 *   NULL is the correct answer" (same pattern as channelMappedAt);
 * - every row update is guarded `analyticsBackfilledAt IS NULL`, so a
 *   crash, a restart, or two instances racing can never double-apply or
 *   overwrite a live writer's values;
 * - derivation is deterministic, so reprocessing a row (marker lost)
 *   reproduces the same values;
 * - batches are small (default 500) with a yield between them, and the
 *   run starts after bootstrap without blocking it — a large historical
 *   table backfills in the background while the app serves traffic.
 *
 * Failure behaviour: a missing column (image ahead of migration) or any
 * batch error logs and stops this boot's run; the next boot resumes from
 * the marker. The backfill NEVER fails application startup.
 *
 * Kill switch / tuning (env): ANALYTICS_BACKFILL_DISABLED=true disables;
 * ANALYTICS_BACKFILL_BATCH_SIZE overrides the batch size (clamped
 * 50..5000).
 */

const DEFAULT_BATCH_SIZE = 500;
const BATCH_PAUSE_MS = 50;
const START_DELAY_MS = 2_000;

interface BackfillRow {
  id: string;
  kind: string;
  source: string | null;
  salesChannel: string | null;
  sourcePlatform: string | null;
  sourceType: string | null;
  sourceEntity: string | null;
  attribution: unknown;
  timeline: unknown;
  posSession: { showroomId: string } | null;
  returnOfOrder: InheritedDims | null;
  exchangeOfOrder: InheritedDims | null;
}

interface InheritedDims {
  salesChannelType: string | null;
  marketingChannel: string | null;
  showroomId: string | null;
  analyticsBackfilledAt: Date | null;
}

function utmSourceOf(attribution: unknown): string | null {
  if (!attribution || typeof attribution !== 'object') return null;
  const utm = (attribution as Record<string, unknown>).utm;
  if (!utm || typeof utm !== 'object') return null;
  const source = (utm as Record<string, unknown>).source;
  return typeof source === 'string' && source.trim() ? source : null;
}

@Injectable()
export class AnalyticsBackfillService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(AnalyticsBackfillService.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private destroyed = false;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    if (process.env.ANALYTICS_BACKFILL_DISABLED === 'true') {
      this.logger.log('P12 analytics backfill disabled by env');
      return;
    }
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setTimeout(() => {
      void this.run().catch((e) =>
        this.logger.warn(`P12 analytics backfill stopped: ${e?.message ?? e}`),
      );
    }, START_DELAY_MS);
    // Never keep the process alive just for the backfill.
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private batchSize(): number {
    const raw = Number(process.env.ANALYTICS_BACKFILL_BATCH_SIZE);
    if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_BATCH_SIZE;
    return Math.min(5000, Math.max(50, Math.floor(raw)));
  }

  /** Drain the work set. Returns rows stamped. Safe to call repeatedly. */
  async run(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let total = 0;
    try {
      const showroomByName = await this.loadShowroomIndex();
      for (;;) {
        if (this.destroyed) break;
        const stamped = await this.runBatch(showroomByName);
        total += stamped;
        if (stamped === 0) break;
        await new Promise((r) => setTimeout(r, BATCH_PAUSE_MS));
      }
      if (total > 0) {
        this.logger.log(`P12 analytics backfill complete: ${total} orders`);
      }
      return total;
    } finally {
      this.running = false;
    }
  }

  /** Unique showroom name (lowercase) -> id. Ambiguous names are dropped. */
  private async loadShowroomIndex(): Promise<Map<string, string>> {
    const rows = await this.prisma.warehouse.findMany({
      where: { type: 'showroom' },
      select: { id: true, name: true },
    });
    const index = new Map<string, string>();
    const ambiguous = new Set<string>();
    for (const row of rows) {
      const key = row.name.trim().toLowerCase();
      if (!key) continue;
      if (index.has(key)) ambiguous.add(key);
      else index.set(key, row.id);
    }
    for (const key of ambiguous) index.delete(key);
    return index;
  }

  private async runBatch(
    showroomByName: Map<string, string>,
  ): Promise<number> {
    const rows = (await this.prisma.order.findMany({
      where: { analyticsBackfilledAt: null },
      orderBy: { createdAt: 'asc' },
      take: this.batchSize(),
      select: {
        id: true,
        kind: true,
        source: true,
        salesChannel: true,
        sourcePlatform: true,
        sourceType: true,
        sourceEntity: true,
        attribution: true,
        timeline: true,
        posSession: { select: { showroomId: true } },
        returnOfOrder: {
          select: {
            salesChannelType: true,
            marketingChannel: true,
            showroomId: true,
            analyticsBackfilledAt: true,
          },
        },
        exchangeOfOrder: {
          select: {
            salesChannelType: true,
            marketingChannel: true,
            showroomId: true,
            analyticsBackfilledAt: true,
          },
        },
      },
    })) as unknown as BackfillRow[];
    if (rows.length === 0) return 0;

    // One aggregate for the whole batch: MAX(Dispatch.deliveredAt) per order.
    const dispatchMax = await this.prisma.dispatch.groupBy({
      by: ['orderId'],
      where: { orderId: { in: rows.map((r) => r.id) } },
      _max: { deliveredAt: true },
    });
    const deliveredAtByOrder = new Map<string, Date | null>(
      dispatchMax
        .filter((d) => d.orderId)
        .map((d) => [d.orderId as string, d._max.deliveredAt ?? null]),
    );

    let stamped = 0;
    for (const row of rows) {
      const data = this.deriveRow(
        row,
        deliveredAtByOrder.get(row.id) ?? null,
        showroomByName,
      );
      if (!data) continue; // original not stamped yet — retry next pass
      // Guarded update: only an unstamped row is written. A concurrent
      // instance or live writer winning the race makes this a no-op.
      const res = await this.prisma.order.updateMany({
        where: { id: row.id, analyticsBackfilledAt: null },
        data: data as any,
      });
      stamped += res.count;
    }
    // A batch where every row deferred (originals unstamped) would spin:
    // originals sort earlier by createdAt, so this only happens if the
    // original was deleted/never stamps — stop and resume next boot.
    if (stamped === 0) {
      this.logger.warn(
        `P12 analytics backfill: ${rows.length} rows deferred (originals unstamped); resuming next boot`,
      );
      return 0;
    }
    return stamped;
  }

  /**
   * Pure per-row derivation (unit-tested). Returns null only for an
   * exchange/RTN leg whose original has not been stamped yet — inheriting
   * NULLs and stamping would freeze the wrong answer.
   */
  deriveRow(
    row: BackfillRow,
    dispatchDeliveredAt: Date | null,
    showroomByName: Map<string, string>,
  ): Record<string, unknown> | null {
    const recognition = deriveRecognition(row.timeline, dispatchDeliveredAt);
    const original = row.returnOfOrder ?? row.exchangeOfOrder ?? null;
    let salesChannelType: string | null;
    let marketingChannel: string | null;
    let showroomId: string | null;
    if (original) {
      if (!original.analyticsBackfilledAt && !original.salesChannelType) {
        return null;
      }
      salesChannelType = original.salesChannelType;
      marketingChannel = original.marketingChannel;
      showroomId = original.showroomId;
    } else {
      const resolved = resolveChannels({
        salesChannel: row.salesChannel,
        source: row.source,
        sourcePlatform: row.sourcePlatform,
        sourceType: row.sourceType,
        sourceEntity: row.sourceEntity,
        utmSource: utmSourceOf(row.attribution),
      });
      salesChannelType = resolved.salesChannelType;
      marketingChannel = resolved.marketingChannel;
      showroomId =
        row.posSession?.showroomId ??
        (resolved.showroomName
          ? (showroomByName.get(resolved.showroomName.trim().toLowerCase()) ??
            null)
          : null);
    }
    return {
      salesChannelType,
      marketingChannel,
      showroomId,
      firstDeliveredAt: recognition.firstDeliveredAt,
      revenueDate: recognition.revenueDate,
      revenueDateSource: recognition.revenueDateSource,
      analyticsBackfilledAt: new Date(),
    };
  }
}
