# Analytics daily rollups — Phase 5 WS-B (P11)

Precomputed per-(Dhaka day, status, channel) sums of the
ORDER-derived P&L lines, so P&L / overview / sales / trends range scans
read a handful of rows instead of re-loading the whole order
history and re-running `computePnl` in JS.

## Files

| File | What it is |
| --- | --- |
| `prisma/schema.prisma` — `AnalyticsDailyRollup` | The table (appended; no existing model touched). |
| `prisma/migrations/20261216210000_analytics_daily_rollups/migration.sql` | Two additive tables + indexes (tenant-free; no RLS). |
| `rollups/rollup-derive.ts` | Pure derivation: `PnlOrderInput[]` → per-day buckets. Mirrors `computePnl` operation-for-operation. No Prisma, no Nest. |
| `rollups/rollup-refresh.service.ts` | Incremental refresh (whole-day re-derive), batched/resumable backfill, hourly scheduler + boot backfill, manual triggers. |
| `AnalyticsRollupCoverageDay` | Coverage marker per processed day (incl. empty days) — ST addition; MT treats empty days as uncovered. |
| `rollups/rollup-read.service.ts` | Read interface: `getDailyRollups()`, `sumRange()`, `coverage()`. Dashboard consumes it (see below). |
| `rollups/__tests__/rollup-derive.spec.ts` | Footing tests: rollup sums vs `computePnl` on the same fixtures. |
| `rollups/__tests__/rollup-refresh.service.spec.ts` | Mocked-Prisma service tests. |

## Grain and event dating (the design)

Each measure is dated by **its own event day** (Dhaka calendar day):

- **Recognition measures** (`recognisedOrders`, `grossSales`, `discounts`,
  `cogs`, `fulfillmentCost`, `paymentFees`, `deliveryChargeRetained`,
  `partial*`, `costNotSet*`): the recognition day — Dhaka day of
  `revenueDate` (latest Delivered transition, Dispatch fallback) or the
  latest Partial transition. Built on `revenueDate`, **never** on a
  `createdAt >= range.start` lower bound (excluded-as-wrong: orders
  created before the range deliver inside it — proven by the backdated
  fixture in the footing spec).
- **Return measures** (`returnsAmount`, `returnedCogs`, `damagedCogs`,
  `returnEvents`, `receivedReturnEvents`): the return event day
  (timeline Returned/Damaged transition for whole-order reversals;
  `Return.receivedAt` for item-level returns; damage-log date for later
  damage). A delivery recognised in an earlier period that is returned
  in this period reverses **here** — prior periods are never rewritten.
- **Refund measures** (`refundsReversal`, `informationalRefunds`): the
  refund event day (`processedAt ?? createdAt`), D7-classified exactly
  as `computePnl` classifies them.
- **Cash / booked** (`cashCollected`, `cashPayments`, `bookedAmount`,
  `bookedOrders`): payment / order `createdAt` day (the L3 cash and L1
  booked lenses). Cash counts PAID payments of every non-trashed SALE
  order, recognised or not, exactly as `buildReport` does.

**Dimensions.** `status` is the order's **current** status name at
refresh time (snapshot semantics — a later status change re-derives the
affected days). Unfiltered sums are unaffected; status-filtered sums
are current-status views. `channel` is the canonical V2 channel when
set, else the legacy `salesChannel` mapped through
`LEGACY_CHANNEL_TO_V2`, else the unmapped legacy value
(`WALK_IN`/`OFFLINE`/`OTHER`), else `'UNKNOWN'` (never NULL — NULLs
break the unique key). `kind` is absent by design: the cohort is
SALE-only (`saleOrderOnlyWhere`), so a kind column would be constant.

**Not in this table (deliberate).** Marketing cost (spendDate-dated,
own source table), operating expenses (expenseDate-dated, own table),
and the range-independent diagnostics (undated deliveries,
`returnReceivedUndatedEvents`, strip counters) — none of them can be
summed over days. A P&L consumer adds live marketing + opex to the
rollup's order-derived subtotal. Line-scoped filters
(product/variant/category/warehouse, customer segment, payment method)
also stay on the live path: a `(day, status, channel)` rollup
cannot serve them (same reason R1 holds on the unscoped scope only).

**Known edge — whole-order-reversal receive-damage cost.**
`computePnl` adds a reversal's `receiveDamageCost` only when the
timeline return transition is in range AND the receipt is in range (a
conjunction of two days). A single-day grain cannot represent that
conjunction exactly. The derivation buckets `receiveDamageCost` by the
receipt day and includes it only when the timeline-return day equals
that receipt day (the standard flow: the same staff action writes
both on the same day). When a damaged receipt and its timeline return
fall on different days, the rollup omits the off-day portion; the gap
is exactly that portion's `receiveDamageCost` and is asserted
(quantified) in the footing spec — never silently claimed exact.
Partial orders are unaffected and foot exactly.

## Refresh / backfill

- **Incremental refresh:** a day is re-derived whole — `DELETE` all
  rows for the day, then `INSERT` the fresh rows, and upsert the
  `AnalyticsRollupCoverageDay` marker, in one transaction. Idempotent;
  contributions that moved out of the day (status change, `revenueDate`
  correction, trashed) vanish with the delete. Candidate loading for a
  day uses bounded indexed day predicates only (`revenueDate` /
  `createdAt` / `updatedAt` in the day, plus refunds / PAID payments /
  received returns event-dated in the day) — never a full-history scan.
  `Order.revenueDate` comes from Phase 5 WS-A (P12): integrate WS-A
  before WS-B.
- **Scheduled job:** trailing-7-day refresh every hour (MT: 6h tenant
  sweep; single-tenant affords hourly, bounding past-day staleness to
  ~1h), same `setInterval` pattern as tracking retention cleanup; no
  `@nestjs/schedule`. The trailing window catches late/backdated
  events dated within it. A backdated event older than the window
  needs an explicit `refreshRange()` / `refreshOrder()` / backfill —
  the admin trigger below, not a silent gap.
- **Backfill (Q-S3, automatic):** at boot, if coverage does not span
  earliest-order-day → yesterday, full-history backfill runs in the
  background (one day per transaction, resumable via `fromDay`,
  starting at the earliest of `min(revenueDate)` / `min(createdAt)`).
  Boot never waits on it; readers fall back live for uncovered days.
- **Admin trigger:** `POST /api/business-analytics/rollups/backfill`
  and `GET /api/business-analytics/rollups/coverage`
  (superadmin/admin, `view_analytics` + `view_financial_summary`,
  existing `admin_analytics` licence — no new micro; rollups are
  infrastructure under the analytics surface). Optional
  `{ fromDay, toDay }`; omitted = full history. Response carries the
  coverage report (`daysProcessed`, `rowsWritten`, covered/missing
  days). Missing = never processed, proven by marker absence.
- **COD settlement:** the refresh service takes
  `AnalyticsFulfillmentService` as `@Optional()`. When wired, settled
  COD orders foot exactly like `computePnl`; when absent, COD
  delivery-charge-retained is treated as unsettled
  (`UnavailableSettlementSource`) and the shortfall is exactly the
  settled-COD DCR (visible via `codSettledOrders == 0`).
- **Env:** `ANALYTICS_ROLLUP_REFRESH_ENABLED=false` disables scheduler
  + boot backfill (manual triggers still work);
  `ANALYTICS_ROLLUP_READ_ENABLED=false` forces dashboard live reads.

## Reading / dashboard path

```ts
const rows = await read.getDailyRollups({ startDay: '2026-09-01', endDay: '2026-09-30' });
const totals = await read.sumRange({ startDay: '2026-09-01', endDay: '2026-09-30' });
// totals.netSales / totals.cogsNet / totals.grossProfit are order-derived;
// add live marketing + opex for contribution / net profit.
const cov = await read.coverage({ startDay, endDay });
if (!cov.covered) {
  // Fall back to the live path. A missing day is "not yet rolled up",
  // NEVER zero.
}
```

`DashboardService.getStats` / `getAnalytics` use the rollup for
booked-orders + cash-collected when both dates are explicit Dhaka
day keys and every pre-today day is marker-covered. Live revenue is
the shared `revenueWhere` (PAID + live SALE order) — exactly the
rollup cash cohort — so trashed/non-SALE payments need no
cohort-difference fallback. Today..end is always live and added
(day-partitioned measures, exact split, today never stale). Any
other case — including rollup errors — runs the live queries for
the whole range. Response shape
unchanged. Business-analytics P&L/overview still compute live
(`computePnl` in TS is the oracle; MT Rust adapters are NOT ported);
the read service is ready for them when a later phase switches them.

`sumRange()` sums in integer cents and rounds back to 2dp, so range
sums foot exactly. `netSales` (= gross − discounts − returns −
refundsReversal) and `cogsNet` (= cogs − returnedCogs + damagedCogs)
are stored per row and sum correctly because every input is additive.
`partialReturnedAmount` is informational only — never subtract it
again (the returned portion of a Partial order is already excluded
from gross via kept-items recognition).

## Footing verification

`rollups/__tests__/rollup-derive.spec.ts` compares rollup sums vs
`computePnl` (the oracle) on fixtures covering online/COD recognition,
partial kept-items, whole-order reversal on a later day, damaged
receipts, received returns, later damage, reversal vs informational
refunds, backdated delivery, undated delivery, and manual
cost-not-set lines — over single days, the full month, and a range
starting before any delivery. See the spec for exact numbers; the
only quantified non-footing case is the split-day damage edge above.
