-- Phase 5 WS-B (2026-12-16): analytics daily rollups (P11), tenant-free
-- port of MT 20261208010000_analytics_daily_rollups. No tenant_id, no
-- RLS (single-tenant install). Purely additive: two new tables + four
-- indexes on existing tables; no column is altered, no data rewrite.
-- Tables are EMPTY after this migration; rows are produced by
-- AnalyticsDailyRollupRefreshService (boot backfill + hourly trailing
-- refresh). Readers must treat a day with no AnalyticsRollupCoverageDay
-- marker as "not yet rolled up", never as zero, and fall back to the
-- live path (see src/business-analytics/rollups/README.md).
--
-- Grain: one row per (date, status, channel), date = Dhaka calendar day
-- of the event that produced the measures (recognition day for
-- gross/COGS, return-event day for returns, refund-event day for
-- refunds, createdAt day for cash/booked). Money is Decimal(12,2): a
-- busy day sum, not one order.
--
-- LOCKING: CREATE TABLE + plain CREATE INDEX, same convention as the
-- media-folders migration. lock_timeout fails fast instead of queueing
-- behind a long-running query. The four indexes on Order/Payment/
-- Refund/Return serve the refresh candidate loading (bounded day
-- predicates); on a very large production table build them
-- CONCURRENTLY out of band first (names must match), then run this.
-- NO BACKFILL IN THIS FILE: backfill is the batched, idempotent,
-- resumable service path (one day per transaction), started
-- automatically at boot (Q-S3).
--
-- DEPENDENCY: Order."revenueDate" + its index come from Phase 5 WS-A
-- (P12 recognition dates). Integrate WS-A before WS-B.

SET lock_timeout = '3s';

CREATE TABLE "AnalyticsDailyRollup" (

    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "recognisedOrders" INTEGER NOT NULL DEFAULT 0,
    "grossSales" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discounts" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "cogs" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "fulfillmentCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "paymentFees" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "deliveryChargeRetained" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "partialOrders" INTEGER NOT NULL DEFAULT 0,
    "partialGrossSales" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "partialNetSales" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "partialReturnedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "costNotSetUnits" INTEGER NOT NULL DEFAULT 0,
    "costNotSetAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "costNotSetLines" INTEGER NOT NULL DEFAULT 0,
    "cogsActualUnits" INTEGER NOT NULL DEFAULT 0,
    "cogsEstimatedUnits" INTEGER NOT NULL DEFAULT 0,
    "cogsUnavailableUnits" INTEGER NOT NULL DEFAULT 0,
    "cogsUnavailableItems" INTEGER NOT NULL DEFAULT 0,
    "shipActualOrders" INTEGER NOT NULL DEFAULT 0,
    "shipEstimatedOrders" INTEGER NOT NULL DEFAULT 0,
    "shipUnavailableOrders" INTEGER NOT NULL DEFAULT 0,
    "paidPayments" INTEGER NOT NULL DEFAULT 0,
    "paymentsWithFee" INTEGER NOT NULL DEFAULT 0,
    "paymentsWithoutFee" INTEGER NOT NULL DEFAULT 0,
    "onlineRecognisedOrders" INTEGER NOT NULL DEFAULT 0,
    "codRecognisedOrders" INTEGER NOT NULL DEFAULT 0,
    "codSettledOrders" INTEGER NOT NULL DEFAULT 0,
    "codUnsettledOrders" INTEGER NOT NULL DEFAULT 0,
    "deliveryChargeInferences" INTEGER NOT NULL DEFAULT 0,
    "excludedCodShippingCharge" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "returnsAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "returnedCogs" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "damagedCogs" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "returnEvents" INTEGER NOT NULL DEFAULT 0,
    "receivedReturnEvents" INTEGER NOT NULL DEFAULT 0,
    "refundsReversal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "informationalRefunds" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "cashCollected" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "cashPayments" INTEGER NOT NULL DEFAULT 0,
    "bookedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "bookedOrders" INTEGER NOT NULL DEFAULT 0,
    "netSales" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "cogsNet" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AnalyticsDailyRollup_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AnalyticsDailyRollup_date_status_channel_key" ON "AnalyticsDailyRollup"("date", "status", "channel");
CREATE INDEX "AnalyticsDailyRollup_date_idx" ON "AnalyticsDailyRollup"("date");
CREATE INDEX "AnalyticsDailyRollup_date_channel_idx" ON "AnalyticsDailyRollup"("date", "channel");
CREATE INDEX "AnalyticsDailyRollup_date_status_idx" ON "AnalyticsDailyRollup"("date", "status");

-- Coverage markers: one row per processed Dhaka day (including
-- legitimately empty days), written in the same transaction as the
-- day's rollup rows. This is the proof a day was processed.
CREATE TABLE "AnalyticsRollupCoverageDay" (
    "date" DATE NOT NULL,
    "rowsWritten" INTEGER NOT NULL DEFAULT 0,
    "refreshedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AnalyticsRollupCoverageDay_pkey" PRIMARY KEY ("date")
);

-- Refresh candidate-loading indexes (bounded day predicates).
CREATE INDEX "Order_updatedAt_idx" ON "Order"("updatedAt");
CREATE INDEX "Payment_status_createdAt_idx" ON "Payment"("status", "createdAt");
CREATE INDEX "Refund_status_processedAt_idx" ON "Refund"("status", "processedAt");
CREATE INDEX "Return_receivedAt_idx" ON "Return"("receivedAt");
