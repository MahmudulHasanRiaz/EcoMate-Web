-- Phase 7 (M2 Sales Channels / External Stores BYO): 8 new tables
-- + 3 additive nullable Order columns. Expand-only: no existing
-- column touched, previous app version keeps working (rollback =
-- redeploy prior image; rollback.sql drops the new objects).
-- IF NOT EXISTS / DO guards + per-column ADD COLUMN IF NOT EXISTS
-- keep it redeploy-safe after a partial apply AND heal drifted
-- pre-existing tables missing columns (demo P3018: StoreWebhookDelivery
-- existed without "deliveryId", so its unique index failed). Probe entry: resolve-failed-migrations.sh probe_ddl()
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
-- Heal drifted pre-existing "ExternalStore" (db-push/partial era): ensure every column.
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "name" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "domainNormalised" TEXT;
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "providerStoreId" TEXT;
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "healthState" TEXT NOT NULL DEFAULT 'DISCONNECTED';
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "autoSyncEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "logoUrl" TEXT;
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "settings" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "pluginVersion" TEXT;
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "capabilities" JSONB;
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "lastSyncAt" TIMESTAMP(3);
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "lastHealthCheckAt" TIMESTAMP(3);
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "lastError" TEXT;
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "ExternalStore" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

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
-- Heal drifted pre-existing "ExternalStoreCredential" (db-push/partial era): ensure every column.
ALTER TABLE "ExternalStoreCredential" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "ExternalStoreCredential" ADD COLUMN IF NOT EXISTS "storeId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ExternalStoreCredential" ADD COLUMN IF NOT EXISTS "credentialsEnc" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ExternalStoreCredential" ADD COLUMN IF NOT EXISTS "keyFingerprint" TEXT;
ALTER TABLE "ExternalStoreCredential" ADD COLUMN IF NOT EXISTS "rotatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "ExternalStoreCredential" ADD COLUMN IF NOT EXISTS "rotatedById" TEXT;
ALTER TABLE "ExternalStoreCredential" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "ExternalStoreCredential" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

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
-- Heal drifted pre-existing "ExternalStoreHealthCheck" (db-push/partial era): ensure every column.
ALTER TABLE "ExternalStoreHealthCheck" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "ExternalStoreHealthCheck" ADD COLUMN IF NOT EXISTS "storeId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ExternalStoreHealthCheck" ADD COLUMN IF NOT EXISTS "state" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ExternalStoreHealthCheck" ADD COLUMN IF NOT EXISTS "reason" TEXT;
ALTER TABLE "ExternalStoreHealthCheck" ADD COLUMN IF NOT EXISTS "reachable" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ExternalStoreHealthCheck" ADD COLUMN IF NOT EXISTS "authenticated" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ExternalStoreHealthCheck" ADD COLUMN IF NOT EXISTS "permissionsOk" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ExternalStoreHealthCheck" ADD COLUMN IF NOT EXISTS "detail" JSONB;
ALTER TABLE "ExternalStoreHealthCheck" ADD COLUMN IF NOT EXISTS "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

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
-- Heal drifted pre-existing "StoreSyncRun" (db-push/partial era): ensure every column.
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "storeId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "scope" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "trigger" TEXT NOT NULL DEFAULT 'MANUAL';
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'QUEUED';
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "totalCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "succeededCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "skippedCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "failedCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "error" TEXT;
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "createdById" TEXT;
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "startedAt" TIMESTAMP(3);
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "finishedAt" TIMESTAMP(3);
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "StoreSyncRun" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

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
-- Heal drifted pre-existing "StoreSyncLog" (db-push/partial era): ensure every column.
ALTER TABLE "StoreSyncLog" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "StoreSyncLog" ADD COLUMN IF NOT EXISTS "storeId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoreSyncLog" ADD COLUMN IF NOT EXISTS "runId" TEXT;
ALTER TABLE "StoreSyncLog" ADD COLUMN IF NOT EXISTS "level" TEXT NOT NULL DEFAULT 'info';
ALTER TABLE "StoreSyncLog" ADD COLUMN IF NOT EXISTS "scope" TEXT;
ALTER TABLE "StoreSyncLog" ADD COLUMN IF NOT EXISTS "message" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoreSyncLog" ADD COLUMN IF NOT EXISTS "detail" JSONB;
ALTER TABLE "StoreSyncLog" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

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
-- Heal drifted pre-existing "ExternalStoreProduct" (db-push/partial era): ensure every column.
ALTER TABLE "ExternalStoreProduct" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "ExternalStoreProduct" ADD COLUMN IF NOT EXISTS "storeId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ExternalStoreProduct" ADD COLUMN IF NOT EXISTS "productId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ExternalStoreProduct" ADD COLUMN IF NOT EXISTS "externalProductId" TEXT;
ALTER TABLE "ExternalStoreProduct" ADD COLUMN IF NOT EXISTS "variantRefs" JSONB;
ALTER TABLE "ExternalStoreProduct" ADD COLUMN IF NOT EXISTS "assigned" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ExternalStoreProduct" ADD COLUMN IF NOT EXISTS "syncState" TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE "ExternalStoreProduct" ADD COLUMN IF NOT EXISTS "lastError" TEXT;
ALTER TABLE "ExternalStoreProduct" ADD COLUMN IF NOT EXISTS "lastSyncedAt" TIMESTAMP(3);
ALTER TABLE "ExternalStoreProduct" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "ExternalStoreProduct" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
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
-- Heal drifted pre-existing "StoreWebhookDelivery" (db-push/partial era): ensure every column.
ALTER TABLE "StoreWebhookDelivery" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "StoreWebhookDelivery" ADD COLUMN IF NOT EXISTS "storeId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoreWebhookDelivery" ADD COLUMN IF NOT EXISTS "topic" TEXT;
ALTER TABLE "StoreWebhookDelivery" ADD COLUMN IF NOT EXISTS "deliveryId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoreWebhookDelivery" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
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
-- Heal drifted pre-existing "StoreSyncIssue" (db-push/partial era): ensure every column.
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "storeId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "code" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "objectType" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "objectKey" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "message" TEXT NOT NULL DEFAULT '';
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'OPEN';
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "occurrences" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "StoreSyncIssue" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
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
