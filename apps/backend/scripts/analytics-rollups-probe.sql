-- Analytics daily rollups probe (Phase 5 WS-B). READ-ONLY.
-- Run on demo after deploy: psql "$DATABASE_URL" -f analytics-rollups-probe.sql
-- Expect: both tables exist; coverage spans earliest order day..yesterday
-- after boot backfill; missing_days = 0 in that span; footing spot-check
-- bookedOrders/cashCollected for a closed day matches the live counts.

-- 1. Tables + indexes present?
SELECT tablename FROM pg_tables
WHERE tablename IN ('AnalyticsDailyRollup', 'AnalyticsRollupCoverageDay');
SELECT indexname FROM pg_indexes
WHERE indexname IN (
  'AnalyticsDailyRollup_date_status_channel_key',
  'AnalyticsDailyRollup_date_idx',
  'Order_updatedAt_idx',
  'Payment_status_createdAt_idx',
  'Refund_status_processedAt_idx',
  'Return_receivedAt_idx'
);

-- 2. Coverage span + gaps (Dhaka days).
SELECT MIN("date") AS earliest_covered,
       MAX("date") AS latest_covered,
       COUNT(*)    AS covered_days,
       (MAX("date") - MIN("date") + 1) - COUNT(*) AS missing_days_in_span
FROM "AnalyticsRollupCoverageDay";

SELECT (SELECT COUNT(*) FROM "AnalyticsDailyRollup") AS rollup_rows,
       (SELECT COALESCE(SUM("rowsWritten"), 0) FROM "AnalyticsRollupCoverageDay") AS marker_rows_written;

-- 3. Earliest order day (Dhaka) vs earliest covered day: backfill start.
SELECT (MIN("createdAt") AT TIME ZONE 'Asia/Dhaka')::date AS earliest_order_day_dhaka,
       (MIN("revenueDate") AT TIME ZONE 'Asia/Dhaka')::date AS earliest_revenue_day_dhaka
FROM "Order"
WHERE "trashedAt" IS NULL AND "kind" = 'SALE';

-- 4. Footing spot-check, yesterday (Dhaka): rollup booked/cash vs live.
--    bookedOrders must equal live created count; cashCollected must equal
--    live PAID sum on non-trashed SALE orders (= dashboard revenueWhere).
WITH y AS (
  SELECT ((NOW() AT TIME ZONE 'Asia/Dhaka')::date - 1) AS day
)
SELECT
  (SELECT COALESCE(SUM("bookedOrders"), 0) FROM "AnalyticsDailyRollup", y WHERE "date" = y.day) AS rollup_booked_orders,
  (SELECT COUNT(*) FROM "Order", y
    WHERE "trashedAt" IS NULL AND "kind" = 'SALE'
      AND ("createdAt" AT TIME ZONE 'Asia/Dhaka')::date = y.day) AS live_booked_orders,
  (SELECT COALESCE(SUM("cashCollected"), 0) FROM "AnalyticsDailyRollup", y WHERE "date" = y.day) AS rollup_cash,
  (SELECT COALESCE(SUM(p."amount"), 0) FROM "Payment" p
     JOIN "Order" o ON o."id" = p."orderId", y
    WHERE p."status" = 'PAID' AND o."trashedAt" IS NULL AND o."kind" = 'SALE'
      AND (p."createdAt" AT TIME ZONE 'Asia/Dhaka')::date = y.day) AS live_cash,
  (SELECT COUNT(*) FROM "Payment" p
     JOIN "Order" o ON o."id" = p."orderId", y
    WHERE p."status" = 'PAID' AND (o."trashedAt" IS NOT NULL OR o."kind" <> 'SALE')
      AND (p."createdAt" AT TIME ZONE 'Asia/Dhaka')::date = y.day) AS excluded_paid_payments_yesterday;
