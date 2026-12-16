-- Rollback for 20261217000000_sales_channels_external_stores.
-- DESTRUCTIVE for external-store data only (channels, encrypted
-- credentials, health checks, sync runs/logs) plus the two additive
-- Order origin columns. Prefer redeploying the prior image and
-- leaving the tables in place; run this only when the feature is
-- being removed for good.

SET lock_timeout = '3s';

ALTER TABLE "Order" DROP CONSTRAINT IF EXISTS "Order_externalStoreId_fkey";
DROP INDEX IF EXISTS "Order_externalStore_externalOrder_key";
DROP INDEX IF EXISTS "Order_externalStoreId_idx";
DROP INDEX IF EXISTS "Order_externalOrderNumber_idx";
ALTER TABLE "Order" DROP COLUMN IF EXISTS "externalOrderNumber";
ALTER TABLE "Order" DROP COLUMN IF EXISTS "externalOrderId";
ALTER TABLE "Order" DROP COLUMN IF EXISTS "externalStoreId";

DROP TABLE IF EXISTS "StoreSyncIssue" CASCADE;
DROP TABLE IF EXISTS "StoreWebhookDelivery" CASCADE;
DROP TABLE IF EXISTS "ExternalStoreProduct" CASCADE;
DROP TABLE IF EXISTS "StoreSyncLog" CASCADE;
DROP TABLE IF EXISTS "StoreSyncRun" CASCADE;
DROP TABLE IF EXISTS "ExternalStoreHealthCheck" CASCADE;
DROP TABLE IF EXISTS "ExternalStoreCredential" CASCADE;
DROP TABLE IF EXISTS "ExternalStore" CASCADE;
