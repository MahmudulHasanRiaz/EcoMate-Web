-- Phase 7 (M2 Sales Channels / External Stores BYO): 8 new tables
-- + 3 additive nullable Order columns. Expand-only: no existing
-- column touched, previous app version keeps working (rollback =
-- redeploy prior image; rollback.sql drops the new objects).
-- IF NOT EXISTS / DO guards keep it redeploy-safe after a partial
-- apply. Probe entry: resolve-failed-migrations.sh probe_ddl()
-- 20261217000000_sales_channels_external_stores (tables=8, cols=3).

SET lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS "ExternalStore" (
    "id" TEXT PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "domainNormalised" TEXT,
    "providerStoreId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "healthState" TEXT NOT NULL DEFAULT 'DISCONNECTED',
    "autoSyncEnabled" BOOLEAN NOT NULL DEFAULT true,
    "logoUrl" TEXT,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "pluginVersion" TEXT,
    "capabilities" JSONB,
    "lastSyncAt" TIMESTAMP(3),
    "lastHealthCheckAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExternalStore_kind_domainNormalised_key" ON "ExternalStore"("kind", "domainNormalised");
CREATE INDEX IF NOT EXISTS "ExternalStore_kind_status_idx" ON "ExternalStore"("kind", "status");
CREATE INDEX IF NOT EXISTS "ExternalStore_status_idx" ON "ExternalStore"("status");
CREATE INDEX IF NOT EXISTS "ExternalStore_createdAt_idx" ON "ExternalStore"("createdAt");

CREATE TABLE IF NOT EXISTS "ExternalStoreCredential" (
    "id" TEXT PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "credentialsEnc" TEXT NOT NULL,
    "keyFingerprint" TEXT,
    "rotatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rotatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX IF NOT EXISTS "ExternalStoreCredential_storeId_rotatedAt_idx" ON "ExternalStoreCredential"("storeId", "rotatedAt");

CREATE TABLE IF NOT EXISTS "ExternalStoreHealthCheck" (
    "id" TEXT PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "reason" TEXT,
    "reachable" BOOLEAN NOT NULL DEFAULT false,
    "authenticated" BOOLEAN NOT NULL DEFAULT false,
    "permissionsOk" BOOLEAN NOT NULL DEFAULT false,
    "detail" JSONB,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "ExternalStoreHealthCheck_storeId_checkedAt_idx" ON "ExternalStoreHealthCheck"("storeId", "checkedAt");
CREATE INDEX IF NOT EXISTS "ExternalStoreHealthCheck_checkedAt_idx" ON "ExternalStoreHealthCheck"("checkedAt");

CREATE TABLE IF NOT EXISTS "StoreSyncRun" (
    "id" TEXT PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "trigger" TEXT NOT NULL DEFAULT 'MANUAL',
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "totalCount" INTEGER NOT NULL DEFAULT 0,
    "succeededCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdById" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX IF NOT EXISTS "StoreSyncRun_storeId_createdAt_idx" ON "StoreSyncRun"("storeId", "createdAt");
CREATE INDEX IF NOT EXISTS "StoreSyncRun_storeId_scope_createdAt_idx" ON "StoreSyncRun"("storeId", "scope", "createdAt");
CREATE INDEX IF NOT EXISTS "StoreSyncRun_status_createdAt_idx" ON "StoreSyncRun"("status", "createdAt");

CREATE TABLE IF NOT EXISTS "StoreSyncLog" (
    "id" TEXT PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "runId" TEXT,
    "level" TEXT NOT NULL DEFAULT 'info',
    "scope" TEXT,
    "message" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "StoreSyncLog_storeId_createdAt_idx" ON "StoreSyncLog"("storeId", "createdAt");
CREATE INDEX IF NOT EXISTS "StoreSyncLog_runId_createdAt_idx" ON "StoreSyncLog"("runId", "createdAt");
CREATE INDEX IF NOT EXISTS "StoreSyncLog_level_createdAt_idx" ON "StoreSyncLog"("level", "createdAt");

-- Order origin link (additive, nullable).
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "externalStoreId" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "externalOrderId" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "externalOrderNumber" TEXT;
CREATE INDEX IF NOT EXISTS "Order_externalOrderNumber_idx" ON "Order"("externalOrderNumber");
CREATE INDEX IF NOT EXISTS "Order_externalStoreId_idx" ON "Order"("externalStoreId");
CREATE UNIQUE INDEX IF NOT EXISTS "Order_externalStore_externalOrder_key" ON "Order"("externalStoreId", "externalOrderId");

-- Foreign keys (DO-guarded for redeploy safety).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExternalStoreCredential_storeId_fkey') THEN
    ALTER TABLE "ExternalStoreCredential" ADD CONSTRAINT "ExternalStoreCredential_storeId_fkey"
      FOREIGN KEY ("storeId") REFERENCES "ExternalStore"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExternalStoreHealthCheck_storeId_fkey') THEN
    ALTER TABLE "ExternalStoreHealthCheck" ADD CONSTRAINT "ExternalStoreHealthCheck_storeId_fkey"
      FOREIGN KEY ("storeId") REFERENCES "ExternalStore"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StoreSyncRun_storeId_fkey') THEN
    ALTER TABLE "StoreSyncRun" ADD CONSTRAINT "StoreSyncRun_storeId_fkey"
      FOREIGN KEY ("storeId") REFERENCES "ExternalStore"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StoreSyncLog_storeId_fkey') THEN
    ALTER TABLE "StoreSyncLog" ADD CONSTRAINT "StoreSyncLog_storeId_fkey"
      FOREIGN KEY ("storeId") REFERENCES "ExternalStore"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StoreSyncLog_runId_fkey') THEN
    ALTER TABLE "StoreSyncLog" ADD CONSTRAINT "StoreSyncLog_runId_fkey"
      FOREIGN KEY ("runId") REFERENCES "StoreSyncRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Order_externalStoreId_fkey') THEN
    ALTER TABLE "Order" ADD CONSTRAINT "Order_externalStoreId_fkey"
      FOREIGN KEY ("externalStoreId") REFERENCES "ExternalStore"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "ExternalStoreProduct" (
    "id" TEXT PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "externalProductId" TEXT,
    "variantRefs" JSONB,
    "assigned" BOOLEAN NOT NULL DEFAULT true,
    "syncState" TEXT NOT NULL DEFAULT 'pending',
    "lastError" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "ExternalStoreProduct_store_product_key" ON "ExternalStoreProduct"("storeId", "productId");
CREATE UNIQUE INDEX IF NOT EXISTS "ExternalStoreProduct_store_external_key" ON "ExternalStoreProduct"("storeId", "externalProductId");
CREATE INDEX IF NOT EXISTS "ExternalStoreProduct_store_assigned_idx" ON "ExternalStoreProduct"("storeId", "assigned");
CREATE INDEX IF NOT EXISTS "ExternalStoreProduct_product_idx" ON "ExternalStoreProduct"("productId");

CREATE TABLE IF NOT EXISTS "StoreWebhookDelivery" (
    "id" TEXT PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "topic" TEXT,
    "deliveryId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "StoreWebhookDelivery_store_delivery_key" ON "StoreWebhookDelivery"("storeId", "deliveryId");
CREATE INDEX IF NOT EXISTS "StoreWebhookDelivery_createdAt_idx" ON "StoreWebhookDelivery"("createdAt");

CREATE TABLE IF NOT EXISTS "StoreSyncIssue" (
    "id" TEXT PRIMARY KEY,
    "storeId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "objectType" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "StoreSyncIssue_store_code_object_key" ON "StoreSyncIssue"("storeId", "code", "objectType", "objectKey");
CREATE INDEX IF NOT EXISTS "StoreSyncIssue_status_lastSeen_idx" ON "StoreSyncIssue"("status", "lastSeenAt");
CREATE INDEX IF NOT EXISTS "StoreSyncIssue_store_status_idx" ON "StoreSyncIssue"("storeId", "status");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ExternalStoreProduct_storeId_fkey') THEN
    ALTER TABLE "ExternalStoreProduct" ADD CONSTRAINT "ExternalStoreProduct_storeId_fkey"
      FOREIGN KEY ("storeId") REFERENCES "ExternalStore"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StoreWebhookDelivery_storeId_fkey') THEN
    ALTER TABLE "StoreWebhookDelivery" ADD CONSTRAINT "StoreWebhookDelivery_storeId_fkey"
      FOREIGN KEY ("storeId") REFERENCES "ExternalStore"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'StoreSyncIssue_storeId_fkey') THEN
    ALTER TABLE "StoreSyncIssue" ADD CONSTRAINT "StoreSyncIssue_storeId_fkey"
      FOREIGN KEY ("storeId") REFERENCES "ExternalStore"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
