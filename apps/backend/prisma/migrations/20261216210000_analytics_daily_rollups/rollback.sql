-- Permanent-abandonment rollback ONLY. Normal rollback = redeploy the
-- prior image and leave the schema in place (additive tables/indexes
-- are inert without the code; readers fall back to the live path).
-- Run manually; Prisma Migrate never executes this file.
DROP TABLE IF EXISTS "AnalyticsRollupCoverageDay";
DROP TABLE IF EXISTS "AnalyticsDailyRollup";
DROP INDEX IF EXISTS "Order_updatedAt_idx";
DROP INDEX IF EXISTS "Payment_status_createdAt_idx";
DROP INDEX IF EXISTS "Refund_status_processedAt_idx";
DROP INDEX IF EXISTS "Return_receivedAt_idx";
