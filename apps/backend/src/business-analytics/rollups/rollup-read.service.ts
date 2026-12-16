/**
 * Analytics daily rollup — read service
 * (Phase 5 WS-B, EcoMate-Web port of MT Piece E, tenant-free).
 *
 * The ONLY read path dashboard / business-analytics consumers need:
 * per-day rollup rows and range sums over the precomputed table.
 * Range reads are small index scans on (date[, channel/status]) — no
 * order-history load, no computePnl re-run.
 *
 * Coverage contract: a day is covered only when its
 * AnalyticsRollupCoverageDay marker exists (written in the same
 * transaction as the day's rows, including legitimately empty days).
 * Callers that need exact numbers MUST check coverage() and fall back
 * to the live path for uncovered days; silently treating a missing
 * day as zero would under-report. The refresh service's boot backfill
 * + hourly trailing refresh is what closes coverage; the reader never
 * invents rows.
 *
 * Money leaves here as plain numbers (Decimal → Number). All stored
 * values are 2dp Decimals; summation is done in integer cents and
 * rounded back to 2dp so a range sum foots exactly (see sumRollupRows).
 */
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  dhakaDayDateFromKey,
  sumRollupRows,
  type DailyRollupRow,
  type RollupTotals,
} from './rollup-derive';

export interface RollupReadQuery {
  /** Inclusive Dhaka day 'YYYY-MM-DD'. */
  startDay: string;
  /** Inclusive Dhaka day 'YYYY-MM-DD'. */
  endDay: string;
  /** Current-status filter (snapshot semantics — see schema docblock). */
  status?: string;
  /** Resolved channel string filter. */
  channel?: string;
}

export interface RollupCoverage {
  startDay: string;
  endDay: string;
  coveredDays: string[];
  /** Days never processed (no marker) — fall back to live for these. */
  missingDays: string[];
  covered: boolean;
}

@Injectable()
export class AnalyticsDailyRollupReadService {
  constructor(private readonly prisma: PrismaService) {}

  /** Per-day rollup rows in range (one row per status × channel). */
  async getDailyRollups(query: RollupReadQuery): Promise<DailyRollupRow[]> {
    const rows = await this.prisma.analyticsDailyRollup.findMany({
      where: {
        date: {
          gte: dhakaDayDateFromKey(query.startDay),
          lte: dhakaDayDateFromKey(query.endDay),
        },
        ...(query.status ? { status: query.status } : {}),
        ...(query.channel ? { channel: query.channel } : {}),
      },
      orderBy: [{ date: 'asc' }, { status: 'asc' }, { channel: 'asc' }],
    });
    return rows.map((r: any): DailyRollupRow => {
      const out: any = {
        date: r.date,
        status: r.status,
        channel: r.channel,
      };
      for (const k of Object.keys(r)) {
        if (k === 'id' || k === 'createdAt' || k === 'updatedAt') {
          continue;
        }
        const v = r[k];
        out[k] =
          v !== null && typeof v === 'object' && typeof v.toNumber === 'function'
            ? v.toNumber()
            : v;
      }
      return out as DailyRollupRow;
    });
  }

  /** Range totals: summed rollup primitives + derived net/gross profit. */
  async sumRange(query: RollupReadQuery): Promise<RollupTotals> {
    const rows = await this.getDailyRollups(query);
    return sumRollupRows(rows);
  }

  /**
   * Which days in the range are proven processed. Exactness rule: only
   * use sumRange() as a live-path replacement when covered is true;
   * fall back to the live path otherwise.
   */
  async coverage(query: RollupReadQuery): Promise<RollupCoverage> {
    const markers = await this.prisma.analyticsRollupCoverageDay.findMany({
      where: {
        date: {
          gte: dhakaDayDateFromKey(query.startDay),
          lte: dhakaDayDateFromKey(query.endDay),
        },
      },
      select: { date: true },
    });
    const coveredSet = new Set(
      markers.map((r: any) =>
        r.date instanceof Date
          ? r.date.toISOString().slice(0, 10)
          : String(r.date).slice(0, 10),
      ),
    );
    const missingDays: string[] = [];
    const coveredDays: string[] = [];
    let cur = dhakaDayDateFromKey(query.startDay);
    const end = dhakaDayDateFromKey(query.endDay);
    while (cur.getTime() <= end.getTime()) {
      // date is stored as UTC midnight of the Dhaka day; the ISO date
      // part IS the Dhaka day key by construction (see dhakaDayDate).
      const key = cur.toISOString().slice(0, 10);
      if (coveredSet.has(key)) coveredDays.push(key);
      else missingDays.push(key);
      cur = new Date(cur.getTime() + 24 * 60 * 60 * 1000);
    }
    return {
      startDay: query.startDay,
      endDay: query.endDay,
      coveredDays,
      missingDays,
      covered: missingDays.length === 0,
    };
  }
}
