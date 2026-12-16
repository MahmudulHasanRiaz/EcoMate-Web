/**
 * Analytics daily rollup — refresh + backfill service
 * (Phase 5 WS-B, EcoMate-Web port of MT Piece E, tenant-free).
 *
 * Owns the AnalyticsDailyRollup rows. Pure derivation lives in
 * rollup-derive.ts; this service only loads candidate orders, derives,
 * and writes whole days.
 *
 * Incremental refresh (the core invariant): a day is re-derived WHOLE —
 * DELETE all rows for the day, then INSERT the freshly derived rows,
 * and upsert the AnalyticsRollupCoverageDay marker, inside one
 * transaction. That makes refresh idempotent and self-healing: an
 * order whose contribution moved out of the day (status change,
 * revenueDate correction, trashed) disappears with the delete, and a
 * re-run over an unchanged day writes identical rows. The marker is
 * what lets readers distinguish "processed, legitimately empty" from
 * "not yet rolled up" — MT has no marker and must treat every empty
 * day as uncovered; the single-tenant port closes that gap.
 *
 * Candidate loading for a day is bounded by indexed day predicates only
 * (never a full-history scan):
 *  - revenueDate in the day (recognition contributions; the column and
 *    its index come from Phase 5 WS-A / P12 — this service must be
 *    integrated after it),
 *  - createdAt in the day (booked lens),
 *  - updatedAt in the day (timeline/status writes the other predicates
 *    cannot see — timeline JSONB has no usable day predicate),
 *  - refunds / PAID payments / received returns event-dated in the day
 *    (their orderIds, then one full order load).
 * The full order load then re-derives every contribution with the same
 * shape buildReport uses (items, payments, refunds, RECEIVED returns,
 * dispatches), so a day refresh also picks up changes to other orders
 * contributing to the same day.
 *
 * Scheduled job: trailing-7-day refresh every hour (MT sweeps every
 * tenant every 6h; a single-tenant install can afford hourly, which
 * bounds past-day staleness to ~1h). Same setInterval pattern as the
 * tracking RetentionCleanupService; this repo has no @nestjs/schedule.
 * The trailing window catches late/backdated events dated within it; a
 * backdated event older than the window needs an explicit
 * refreshRange() / refreshOrder() / backfill() call (admin trigger in
 * business-analytics.controller.ts) — documented, not silently
 * papered over.
 *
 * Boot: if coverage does not yet span earliest-order-day → yesterday,
 * a full-history backfill runs in the BACKGROUND (Q-S3: automatic,
 * idempotent, no manual step, never blocks boot). Readers fall back to
 * the live path for uncovered days until it finishes.
 *
 * COD delivery-charge retained needs the settlement source. The
 * AnalyticsFulfillmentService is @Optional(): when wired (module
 * registration) settled COD orders foot exactly like computePnl; when
 * absent, COD DCR is treated as unsettled
 * (UnavailableSettlementSource) and the shortfall is exactly the
 * settled-COD DCR, visible via codSettledOrders == 0.
 *
 * Env: ANALYTICS_ROLLUP_REFRESH_ENABLED=false disables the scheduler
 * and the boot backfill (service methods still work as manual
 * triggers).
 */
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Prisma, PaymentStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AnalyticsFulfillmentService } from '../analytics-fulfillment.service';
import { LEGACY_CHANNEL_TO_V2 } from '../../sales-channel/legacy-channel-map';
import { UnavailableSettlementSource } from '../settlement-source';
import { RECEIVED_RETURN_STATUSES } from '../../common/finance/return-impact';
import { dhakaDateString } from '../../common/utils/dhaka-time';
import {
  deriveDailyRollups,
  dhakaDayDateFromKey,
  dhakaDayInstants,
  touchedDays,
  type DailyRollupRow,
  type RollupOrderInput,
} from './rollup-derive';
import { schedulersEnabled } from '../../common/worker-mode';

/** Hourly cadence (single-tenant; MT multi-tenant sweep is 6h). */
export const ROLLUP_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
/** Trailing window the scheduled job refreshes (late/backdated events). */
export const ROLLUP_REFRESH_TRAILING_DAYS = 7;
/** Backfill progress is logged every N days. */
const BACKFILL_LOG_EVERY_DAYS = 30;

const ORDER_SELECT = {
  id: true,
  total: true,
  subtotal: true,
  shippingCharge: true,
  discount: true,
  discountType: true,
  channel: true,
  salesChannel: true,
  status: { select: { name: true } },
  timeline: true,
  createdAt: true,
  updatedAt: true,
  paymentOptionType: true,
  customerId: true,
  customerPhone: true,
  guestPhone: true,
  shippingCost: true,
  shippingCostSource: true,
  items: {
    select: {
      productId: true,
      variantId: true,
      price: true,
      quantity: true,
      costSnapshot: true,
      costType: true,
      isManual: true,
      manualName: true,
      addonAmount: true,
      addonCostAmount: true,
    },
  },
  payments: {
    select: {
      amount: true,
      status: true,
      gatewayCode: true,
      feeAmount: true,
      createdAt: true,
    },
  },
  refunds: {
    select: { amount: true, status: true, processedAt: true, createdAt: true },
  },
  returns: {
    where: { status: { in: [...RECEIVED_RETURN_STATUSES] as any } },
    select: {
      id: true,
      status: true,
      receivedAt: true,
      stockReconciledAt: true,
      items: true,
    },
  },
  dispatches: {
    select: { deliveredAt: true },
    orderBy: { deliveredAt: 'desc' },
  },
} as const;

export interface RollupRefreshSummary {
  days: number;
  rowsWritten: number;
  dayKeys: string[];
}

export interface RollupBackfillResult extends RollupRefreshSummary {
  fromDay: string;
  toDay: string;
}

/**
 * Operator coverage report over an inclusive Dhaka-day range.
 * Coverage is proven by AnalyticsRollupCoverageDay markers (written in
 * the same transaction as the day's rows), so a processed-but-empty
 * day IS covered. `missingDays` = days never processed; readers must
 * fall back to the live path for them, never read them as zero.
 */
export interface RollupCoverageReport {
  fromDay: string;
  toDay: string;
  totalDays: number;
  daysCovered: number;
  missingDays: string[];
  fullyCovered: boolean;
  earliestCoveredDay: string | null;
  latestCoveredDay: string | null;
  totalRows: number;
}

/** Resolve an order row to its rollup channel string (never null). */
export function resolveRollupChannel(order: {
  channel?: string | null;
  salesChannel?: string | null;
}): string {
  if (order.channel) return order.channel;
  if (order.salesChannel) {
    return LEGACY_CHANNEL_TO_V2[order.salesChannel] ?? order.salesChannel;
  }
  return 'UNKNOWN';
}

const MONEY_COLUMNS = [
  'grossSales',
  'discounts',
  'cogs',
  'fulfillmentCost',
  'paymentFees',
  'deliveryChargeRetained',
  'partialGrossSales',
  'partialNetSales',
  'partialReturnedAmount',
  'costNotSetAmount',
  'excludedCodShippingCharge',
  'returnsAmount',
  'returnedCogs',
  'damagedCogs',
  'refundsReversal',
  'informationalRefunds',
  'cashCollected',
  'bookedAmount',
  'netSales',
  'cogsNet',
] as const;

@Injectable()
export class AnalyticsDailyRollupRefreshService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    AnalyticsDailyRollupRefreshService.name,
  );
  private timer: NodeJS.Timeout | null = null;
  /** In-process mutex: one refresh/backfill at a time (single instance). */
  private running: Promise<unknown> | null = null;
  // Scheduler/boot-backfill only; manual triggers ignore this.
  // NODE_ENV=test never schedules (mirrors AnalyticsBackfillService) so
  // app-boot specs without a DB stay quiet.
  private readonly enabled =
    process.env.NODE_ENV !== 'test' &&
    (process.env.ANALYTICS_ROLLUP_REFRESH_ENABLED ?? 'true') !== 'false';

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly fulfillment?: AnalyticsFulfillmentService,
  ) {}

  // -- derivation input mapping (mirrors buildReport's mapping) --------

  private toRollupInput(
    o: Record<string, any>,
    settlement: { getCodCollection: (order: { id: string }) => unknown },
  ): RollupOrderInput {
    const deliveredAts = (o.dispatches ?? [])
      .map((d: any) => d.deliveredAt)
      .filter(Boolean)
      .map((d: any) => new Date(d));
    return {
      id: o.id,
      total: Number(o.total),
      subtotal: Number(o.subtotal),
      shippingCharge: Number(o.shippingCharge),
      discount: Number(o.discount),
      discountType: o.discountType === 'percentage' ? 'percentage' : 'flat',
      status: o.status?.name ?? '',
      channel: resolveRollupChannel(o),
      timeline: Array.isArray(o.timeline) ? (o.timeline as any) : [],
      dispatchDeliveredAt:
        deliveredAts.length > 0
          ? new Date(Math.max(...deliveredAts.map((d: Date) => d.getTime())))
          : null,
      createdAt: o.createdAt ? new Date(o.createdAt) : undefined,
      paymentOptionType: o.paymentOptionType,
      customerId: o.customerId,
      customerPhone: o.customerPhone,
      guestPhone: o.guestPhone,
      shippingCost: o.shippingCost === null ? null : Number(o.shippingCost),
      shippingCostSource: o.shippingCostSource,
      items: (o.items ?? []).map((i: any) => ({
        productId: i.productId ?? null,
        variantId: i.variantId ?? null,
        price: Number(i.price),
        quantity: i.quantity,
        costSnapshot: i.costSnapshot === null ? null : Number(i.costSnapshot),
        costType:
          i.costType === 'actual' ||
          i.costType === 'estimated' ||
          i.costType === 'not_set'
            ? i.costType
            : null,
        isManual: !!i.isManual,
        manualName: i.manualName ?? null,
        addonAmount: i.addonAmount == null ? 0 : Number(i.addonAmount),
        addonCostAmount:
          i.addonCostAmount == null ? 0 : Number(i.addonCostAmount),
      })),
      receivedReturns: (o.returns ?? []).map((r: any) => ({
        id: r.id,
        status: r.status,
        receivedAt: r.receivedAt
          ? new Date(r.receivedAt)
          : r.stockReconciledAt
            ? new Date(r.stockReconciledAt)
            : null,
        items: r.items,
      })),
      payments: (o.payments ?? []).map((p: any) => ({
        amount: Number(p.amount),
        status: p.status,
        gatewayCode: p.gatewayCode,
        feeAmount: p.feeAmount === null ? null : Number(p.feeAmount),
        createdAt: new Date(p.createdAt),
      })),
      refunds: (o.refunds ?? []).map((r: any) => ({
        amount: Number(r.amount),
        status: r.status,
        processedAt: r.processedAt ? new Date(r.processedAt) : null,
        createdAt: new Date(r.createdAt),
      })),
      codCollection: (settlement.getCodCollection({ id: o.id }) as any) ?? null,
    };
  }

  // -- candidate loading (bounded day predicates only) -----------------

  private async loadDayCandidates(dayKey: string): Promise<any[]> {
    const { start, end } = dhakaDayInstants(dayKey);
    const baseWhere = { trashedAt: null, kind: 'SALE' } as const;

    const [byRevenue, byCreated, byUpdated, refundOrderIds, paymentOrderIds, returnOrderIds] =
      await Promise.all([
        this.prisma.order.findMany({
          where: { ...baseWhere, revenueDate: { gte: start, lte: end } },
          select: { id: true },
        }),
        this.prisma.order.findMany({
          where: { ...baseWhere, createdAt: { gte: start, lte: end } },
          select: { id: true },
        }),
        this.prisma.order.findMany({
          where: { ...baseWhere, updatedAt: { gte: start, lte: end } },
          select: { id: true },
        }),
        this.prisma.refund
          .findMany({
            where: {
              status: 'completed',
              OR: [
                { processedAt: { gte: start, lte: end } },
                { processedAt: null, createdAt: { gte: start, lte: end } },
              ],
            },
            select: { orderId: true },
          })
          .catch(() => [] as { orderId: string }[]),
        this.prisma.payment.findMany({
          where: {
            status: PaymentStatus.PAID,
            createdAt: { gte: start, lte: end },
          },
          select: { orderId: true },
        }),
        this.prisma.return
          .findMany({
            where: {
              OR: [
                { receivedAt: { gte: start, lte: end } },
                { receivedAt: null, stockReconciledAt: { gte: start, lte: end } },
              ],
            },
            select: { orderId: true },
          })
          .catch(() => [] as { orderId: string }[]),
      ]);

    const ids = new Set<string>();
    for (const row of [...byRevenue, ...byCreated, ...byUpdated]) ids.add(row.id);
    for (const row of [...refundOrderIds, ...paymentOrderIds, ...returnOrderIds]) {
      ids.add(row.orderId);
    }
    if (ids.size === 0) return [];

    return this.prisma.order.findMany({
      where: { ...baseWhere, id: { in: [...ids] } },
      select: ORDER_SELECT,
    });
  }

  private async loadOrdersByIds(ids: string[]): Promise<any[]> {
    if (ids.length === 0) return [];
    return this.prisma.order.findMany({
      where: { trashedAt: null, kind: 'SALE', id: { in: ids } },
      select: ORDER_SELECT,
    });
  }

  private async settlementFor(orders: any[]) {
    const codIds = orders
      .filter((o) => o.paymentOptionType !== 'FULL_PAYMENT' && o.paymentOptionType !== 'PARTIAL_PAYMENT')
      .map((o) => o.id);
    if (this.fulfillment && codIds.length > 0) {
      return this.fulfillment.buildSettlementSource(codIds);
    }
    return new UnavailableSettlementSource();
  }

  private toDbRow(row: DailyRollupRow): Record<string, unknown> {
    const out: Record<string, unknown> = {
      date: row.date,
      status: row.status,
      channel: row.channel,
    };
    for (const k of Object.keys(row)) {
      if (k === 'date' || k === 'status' || k === 'channel') continue;
      const v = (row as unknown as Record<string, unknown>)[k];
      out[k] = (MONEY_COLUMNS as readonly string[]).includes(k)
        ? new Prisma.Decimal(Number(v).toFixed(2))
        : v;
    }
    return out;
  }

  // -- day refresh (idempotent, whole-day) ------------------------------

  /**
   * Re-derive one Dhaka day. Idempotent: a re-run writes identical
   * rows; contributions that moved out of the day vanish with the
   * whole-day delete. The coverage marker is upserted in the same
   * transaction, so a day is never marked covered without its rows
   * (or its proven emptiness).
   */
  async refreshDay(
    dayKey: string,
  ): Promise<{ dayKey: string; rowsWritten: number }> {
    const candidates = await this.loadDayCandidates(dayKey);
    const settlement = await this.settlementFor(candidates);
    const inputs = candidates.map((o) => this.toRollupInput(o, settlement));
    const rows = deriveDailyRollups(inputs).filter(
      (r) => dhakaDateString(r.date) === dayKey,
    );
    const dayDate = dhakaDayDateFromKey(dayKey);
    await this.prisma.$transaction(async (tx: any) => {
      await tx.analyticsDailyRollup.deleteMany({ where: { date: dayDate } });
      if (rows.length > 0) {
        await tx.analyticsDailyRollup.createMany({
          data: rows.map((r) => this.toDbRow(r)),
        });
      }
      await tx.analyticsRollupCoverageDay.upsert({
        where: { date: dayDate },
        create: { date: dayDate, rowsWritten: rows.length },
        update: { rowsWritten: rows.length, refreshedAt: new Date() },
      });
    });
    return { dayKey, rowsWritten: rows.length };
  }

  /** Refresh several Dhaka days (sequential, one transaction per day). */
  async refreshDays(dayKeys: string[]): Promise<RollupRefreshSummary> {
    let rowsWritten = 0;
    const done: string[] = [];
    for (const dayKey of dayKeys) {
      const r = await this.refreshDay(dayKey);
      rowsWritten += r.rowsWritten;
      done.push(dayKey);
    }
    return { days: done.length, rowsWritten, dayKeys: done };
  }

  /** Refresh an inclusive Dhaka-day range. */
  async refreshRange(
    startDay: string,
    endDay: string,
  ): Promise<RollupRefreshSummary> {
    return this.refreshDays(enumerateDays(startDay, endDay));
  }

  /** Refresh the trailing N Dhaka days ending today (scheduled job). */
  async refreshRecent(
    trailingDays: number = ROLLUP_REFRESH_TRAILING_DAYS,
  ): Promise<RollupRefreshSummary> {
    const today = dhakaDateString(new Date());
    const start = addDays(today, -(trailingDays - 1));
    return this.refreshRange(start, today);
  }

  /**
   * Re-derive every day one order touches (admin/manual trigger after
   * an order write, or the wiring point for a future write-hook
   * invalidation). Note: days the order USED to touch before a
   * correction are not discoverable from the current row — the
   * trailing scheduler / refreshRange covers those.
   */
  async refreshOrder(orderId: string): Promise<RollupRefreshSummary> {
    const rows = await this.loadOrdersByIds([orderId]);
    if (rows.length === 0) {
      return { days: 0, rowsWritten: 0, dayKeys: [] };
    }
    const settlement = await this.settlementFor(rows);
    const input = this.toRollupInput(rows[0], settlement);
    return this.refreshDays(touchedDays(input));
  }

  // -- backfill (batched by day, resumable via fromDay) ----------------

  /**
   * Earliest Dhaka day any rollup contribution can land on: the earlier
   * of min(revenueDate) / min(createdAt) over non-trashed SALE orders
   * (booked/cash-only days count too). Null when there are no orders.
   */
  private async earliestOrderDay(): Promise<string | null> {
    const agg = await this.prisma.order.aggregate({
      where: { trashedAt: null, kind: 'SALE' },
      _min: { revenueDate: true, createdAt: true },
    });
    const candidates = [agg._min.revenueDate, agg._min.createdAt].filter(
      Boolean,
    ) as Date[];
    return candidates.length > 0
      ? dhakaDateString(
          new Date(Math.min(...candidates.map((d) => d.getTime()))),
        )
      : null;
  }

  /**
   * One batched backfill from existing Orders by recognition date
   * (never a full-history rescan in one transaction: one day per
   * transaction, resumable by passing fromDay, idempotent on re-run).
   * Covers booked/cash-only days too by starting at the earliest of
   * min(revenueDate) / min(createdAt).
   */
  async backfill(
    opts: { fromDay?: string; toDay?: string } = {},
  ): Promise<RollupBackfillResult> {
    const toDay = opts.toDay ?? dhakaDateString(new Date());
    const fromDay = opts.fromDay ?? (await this.earliestOrderDay()) ?? toDay;
    const days = enumerateDays(fromDay, toDay);
    let rowsWritten = 0;
    for (let i = 0; i < days.length; i++) {
      const r = await this.refreshDay(days[i]);
      rowsWritten += r.rowsWritten;
      if ((i + 1) % BACKFILL_LOG_EVERY_DAYS === 0 || i === days.length - 1) {
        this.logger.log(
          `Rollup backfill: ${i + 1}/${days.length} days ` +
            `(through ${days[i]}, ${rowsWritten} rows)`,
        );
      }
    }
    return { days: days.length, rowsWritten, dayKeys: days, fromDay, toDay };
  }

  /**
   * Coverage report for the admin trigger: which days in the range are
   * proven processed (marker present), plus overall earliest/latest
   * covered day and row count. Defaults span the full history
   * (earliest order day → today, Dhaka), matching backfill defaults.
   */
  async coverageReport(
    opts: { fromDay?: string; toDay?: string } = {},
  ): Promise<RollupCoverageReport> {
    const toDay = opts.toDay ?? dhakaDateString(new Date());
    const fromDay = opts.fromDay ?? (await this.earliestOrderDay()) ?? toDay;
    const days = enumerateDays(fromDay, toDay);

    const [markers, agg] = await Promise.all([
      this.prisma.analyticsRollupCoverageDay.findMany({
        where: {
          date: {
            gte: dhakaDayDateFromKey(fromDay),
            lte: dhakaDayDateFromKey(toDay),
          },
        },
        select: { date: true },
      }),
      this.prisma.analyticsDailyRollup.aggregate({
        _count: { _all: true },
      }),
    ]);
    const bounds = await this.prisma.analyticsRollupCoverageDay.aggregate({
      _min: { date: true },
      _max: { date: true },
    });

    const dayKeyOf = (d: Date | string): string =>
      d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
    const covered = new Set(markers.map((m: any) => dayKeyOf(m.date)));
    const missingDays = days.filter((d) => !covered.has(d));

    return {
      fromDay,
      toDay,
      totalDays: days.length,
      daysCovered: days.length - missingDays.length,
      missingDays,
      fullyCovered: missingDays.length === 0,
      earliestCoveredDay: bounds._min.date ? dayKeyOf(bounds._min.date) : null,
      latestCoveredDay: bounds._max.date ? dayKeyOf(bounds._max.date) : null,
      totalRows: agg._count._all,
    };
  }

  // -- scheduler lifecycle (retention-cleanup pattern) ------------------

  /** Serialise refresh work; a second caller joins the in-flight run. */
  private runExclusive<T>(label: string, fn: () => Promise<T>): Promise<T> {
    if (this.running) {
      this.logger.log(`Rollup ${label} skipped: a refresh is already running`);
      return this.running as Promise<T>;
    }
    const p = fn().finally(() => {
      if (this.running === p) this.running = null;
    });
    this.running = p;
    return p;
  }

  /**
   * Boot path (Q-S3): if coverage does not span earliest-order-day →
   * yesterday, backfill the missing span in the background; otherwise
   * just refresh the trailing window. Never throws into boot.
   */
  async ensureCovered(): Promise<void> {
    const yesterday = addDays(dhakaDateString(new Date()), -1);
    const earliest = await this.earliestOrderDay();
    if (!earliest || earliest > yesterday) {
      await this.refreshRecent();
      return;
    }
    const report = await this.coverageReport({
      fromDay: earliest,
      toDay: yesterday,
    });
    if (!report.fullyCovered) {
      this.logger.log(
        `Rollup coverage incomplete (${report.daysCovered}/${report.totalDays} days) — background backfill ${earliest}..${yesterday}`,
      );
      await this.backfill({ fromDay: earliest, toDay: yesterday });
    }
    await this.refreshRecent();
  }

  async start(): Promise<void> {
    if (this.timer || !this.enabled) return;
    this.timer = setInterval(() => {
      void this.runExclusive('scheduled refresh', () =>
        this.refreshRecent(),
      ).catch((err) =>
        this.logger.error(`Rollup refresh iteration failed: ${err}`),
      );
    }, ROLLUP_REFRESH_INTERVAL_MS);
    this.timer.unref?.();
    this.logger.log(
      `Analytics rollup refresh started (every ${ROLLUP_REFRESH_INTERVAL_MS}ms, trailing ${ROLLUP_REFRESH_TRAILING_DAYS}d)`,
    );
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async onModuleInit(): Promise<void> {

    // WORKER_MODE=worker: schedulers/poll loops run in the API process.

    if (!schedulersEnabled()) return;
    if (!this.enabled) {
      this.logger.log(
        'Analytics rollup refresh disabled (ANALYTICS_ROLLUP_REFRESH_ENABLED=false)',
      );
      return;
    }
    await this.start();
    // Background: boot must not wait on a full-history backfill.
    // Readers fall back to the live path for uncovered days meanwhile.
    void this.runExclusive('boot coverage', () => this.ensureCovered()).catch(
      (err) =>
        this.logger.error(`Analytics rollup boot coverage failed: ${err}`),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }
}

/** Inclusive 'YYYY-MM-DD' day list (Dhaka calendar days, fixed +6, no DST). */
export function enumerateDays(startDay: string, endDay: string): string[] {
  const days: string[] = [];
  let cur = dhakaDayDateFromKey(startDay);
  const end = dhakaDayDateFromKey(endDay);
  while (cur.getTime() <= end.getTime()) {
    days.push(dhakaDateString(new Date(cur.getTime() + 6 * 60 * 60 * 1000)));
    cur = new Date(cur.getTime() + 24 * 60 * 60 * 1000);
  }
  return days;
}

export function addDays(dayKey: string, n: number): string {
  const d = dhakaDayDateFromKey(dayKey);
  const shifted = new Date(d.getTime() + n * 24 * 60 * 60 * 1000 + 6 * 60 * 60 * 1000);
  return dhakaDateString(shifted);
}
