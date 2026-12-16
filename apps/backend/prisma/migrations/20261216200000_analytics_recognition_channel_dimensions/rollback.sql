-- Rollback for 20261216200000_analytics_recognition_channel_dimensions.
-- NOT run by deploy. Normal rollback is redeploying the prior image,
-- which ignores every addition. This file exists only for a deliberate
-- schema revert; it destroys the materialised dimensions/dates (they are
-- re-derivable by the backfill if the migration is re-applied).
SET lock_timeout = '3s';
ALTER TABLE "Order" DROP CONSTRAINT IF EXISTS "Order_showroomId_fkey";
DROP INDEX IF EXISTS "Order_salesChannelType_idx";
DROP INDEX IF EXISTS "Order_marketingChannel_idx";
DROP INDEX IF EXISTS "Order_showroomId_idx";
DROP INDEX IF EXISTS "Order_revenueDate_idx";
DROP INDEX IF EXISTS "Order_kind_revenueDate_idx";
DROP INDEX IF EXISTS "Order_statusId_revenueDate_idx";
DROP INDEX IF EXISTS "Order_analyticsBackfilledAt_idx";
ALTER TABLE "Order" DROP COLUMN IF EXISTS "salesChannelType";
ALTER TABLE "Order" DROP COLUMN IF EXISTS "marketingChannel";
ALTER TABLE "Order" DROP COLUMN IF EXISTS "showroomId";
ALTER TABLE "Order" DROP COLUMN IF EXISTS "firstDeliveredAt";
ALTER TABLE "Order" DROP COLUMN IF EXISTS "revenueDate";
ALTER TABLE "Order" DROP COLUMN IF EXISTS "revenueDateSource";
ALTER TABLE "Order" DROP COLUMN IF EXISTS "analyticsBackfilledAt";
DROP TYPE IF EXISTS "SalesChannelType";
DROP TYPE IF EXISTS "MarketingChannel";
