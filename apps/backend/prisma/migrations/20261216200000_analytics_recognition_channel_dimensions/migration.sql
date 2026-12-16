-- Phase 5 WS-A (P12): analytics recognition dates + channel dimensions.
--
-- Additive only (expand): two new enums, seven nullable columns on "Order",
-- one FK, seven indexes. No existing column is dropped, retyped or
-- rewritten; legacy salesChannel/source* and the canonical
-- channel/sourceSlug dimensions are untouched, so the previous application
-- version keeps working against this schema (rollback = redeploy prior
-- image; see rollback.sql).
--
-- NO BACKFILL IN THIS FILE. A full-table UPDATE inside a transactional
-- migration holds row locks for its whole duration and rolls back
-- everything on timeout. Historical rows are stamped automatically after
-- deploy by AnalyticsBackfillService on boot (Q-S3: batched, idempotent,
-- resumable via the analyticsBackfilledAt marker — no manual step).
--
-- Locking: ADD COLUMN nullable with no default is metadata-only on
-- PG 11+ (instant). Plain CREATE INDEX takes a short ACCESS EXCLUSIVE
-- lock per index — the repo convention; CREATE INDEX CONCURRENTLY cannot
-- run inside Prisma Migrate's transaction. lock_timeout makes the
-- migration fail fast instead of queueing behind a long-running query.
-- IF NOT EXISTS / DO guards keep it redeploy-safe after a partial apply.

SET lock_timeout = '3s';

-- CreateEnum (DDL only; no DML in this file uses the new values)
DO $$ BEGIN
    CREATE TYPE "SalesChannelType" AS ENUM ('ONLINE', 'OFFLINE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    CREATE TYPE "MarketingChannel" AS ENUM ('FACEBOOK', 'MESSENGER', 'INSTAGRAM', 'INSTAGRAM_INBOX', 'TIKTOK', 'TIKTOK_INBOX', 'WHATSAPP', 'THREADS', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AlterTable: P12 dimensions + recognition dates + backfill marker
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "salesChannelType" "SalesChannelType";
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "marketingChannel" "MarketingChannel";
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "showroomId" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "firstDeliveredAt" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "revenueDate" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "revenueDateSource" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "analyticsBackfilledAt" TIMESTAMP(3);

-- CreateIndex: channel/showroom breakdowns + recognition range scans +
-- backfill work set (analyticsBackfilledAt IS NULL)
CREATE INDEX IF NOT EXISTS "Order_salesChannelType_idx" ON "Order"("salesChannelType");
CREATE INDEX IF NOT EXISTS "Order_marketingChannel_idx" ON "Order"("marketingChannel");
CREATE INDEX IF NOT EXISTS "Order_showroomId_idx" ON "Order"("showroomId");
CREATE INDEX IF NOT EXISTS "Order_revenueDate_idx" ON "Order"("revenueDate");
CREATE INDEX IF NOT EXISTS "Order_kind_revenueDate_idx" ON "Order"("kind", "revenueDate");
CREATE INDEX IF NOT EXISTS "Order_statusId_revenueDate_idx" ON "Order"("statusId", "revenueDate");
CREATE INDEX IF NOT EXISTS "Order_analyticsBackfilledAt_idx" ON "Order"("analyticsBackfilledAt");

-- AddForeignKey
DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'Order_showroomId_fkey'
    ) THEN
        ALTER TABLE "Order"
            ADD CONSTRAINT "Order_showroomId_fkey"
            FOREIGN KEY ("showroomId") REFERENCES "Warehouse"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
