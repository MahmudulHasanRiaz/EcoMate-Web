-- Migration feature (SPEC ecomate-migration-protocol v1.0): 5 additive tables.
-- Expand-only, redeploy-safe: CREATE TABLE IF NOT EXISTS + per-column
-- ADD COLUMN IF NOT EXISTS heal (same pattern as 20261217000000).
-- Probe entry needed in scripts/resolve-failed-migrations.sh probe_ddl()
-- 20261221000000_migration_feature (tables=5, cols=0) — coordinator-owned file.

SET lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS "MigrationIdentity" (
    "id" TEXT PRIMARY KEY DEFAULT 'singleton',
    "instanceId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "privateKeyEnc" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "MigrationIdentity" ADD COLUMN IF NOT EXISTS "id" TEXT DEFAULT 'singleton';
ALTER TABLE "MigrationIdentity" ADD COLUMN IF NOT EXISTS "instanceId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationIdentity" ADD COLUMN IF NOT EXISTS "publicKey" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationIdentity" ADD COLUMN IF NOT EXISTS "privateKeyEnc" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationIdentity" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS "MigrationSession" (
    "id" TEXT PRIMARY KEY,
    "migrationId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "transport" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'replace',
    "state" TEXT NOT NULL DEFAULT 'CREATED',
    "codeHash" TEXT,
    "accessTokenHash" TEXT,
    "accessTokenEnc" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "claimedAt" TIMESTAMP(3),
    "claimAttempts" INTEGER NOT NULL DEFAULT 0,
    "targetInstanceId" TEXT,
    "targetPublicKey" TEXT,
    "targetKind" TEXT,
    "sourceBaseUrl" TEXT,
    "packagePath" TEXT,
    "packageSha256" TEXT,
    "packageKeyEnc" TEXT,
    "payloadEnc" TEXT,
    "manifest" JSONB,
    "progress" JSONB,
    "result" JSONB,
    "error" TEXT,
    "failingStep" TEXT,
    "snapshotBackupId" TEXT,
    "watermark" BIGINT,
    "appliedWatermark" BIGINT,
    "cutoverPreApproved" BOOLEAN NOT NULL DEFAULT false,
    "cutoverApprovedAt" TIMESTAMP(3),
    "cutoverRequestedAt" TIMESTAMP(3),
    "frozenAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "migrationId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "direction" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "transport" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "mode" TEXT NOT NULL DEFAULT 'replace';
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "state" TEXT NOT NULL DEFAULT 'CREATED';
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "codeHash" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "accessTokenHash" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "accessTokenEnc" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "accessTokenExpiresAt" TIMESTAMP(3);
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "expiresAt" TIMESTAMP(3);
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "claimedAt" TIMESTAMP(3);
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "claimAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "targetInstanceId" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "targetPublicKey" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "targetKind" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "sourceBaseUrl" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "packagePath" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "packageSha256" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "packageKeyEnc" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "payloadEnc" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "manifest" JSONB;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "progress" JSONB;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "result" JSONB;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "error" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "failingStep" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "snapshotBackupId" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "watermark" BIGINT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "appliedWatermark" BIGINT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "cutoverPreApproved" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "cutoverApprovedAt" TIMESTAMP(3);
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "cutoverRequestedAt" TIMESTAMP(3);
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "frozenAt" TIMESTAMP(3);
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "createdById" TEXT;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "MigrationSession" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS "MigrationImport" (
    "id" TEXT PRIMARY KEY,
    "migrationId" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'replace',
    "filename" TEXT NOT NULL,
    "totalBytes" BIGINT NOT NULL,
    "packageSha256" TEXT NOT NULL,
    "chunkSize" INTEGER NOT NULL DEFAULT 8388608,
    "state" TEXT NOT NULL DEFAULT 'RECEIVING',
    "packagePath" TEXT,
    "packageKeyEnc" TEXT,
    "manifestSummary" JSONB,
    "progress" JSONB,
    "result" JSONB,
    "error" TEXT,
    "failingStep" TEXT,
    "snapshotBackupId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "migrationId" TEXT;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "mode" TEXT NOT NULL DEFAULT 'replace';
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "filename" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "totalBytes" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "packageSha256" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "chunkSize" INTEGER NOT NULL DEFAULT 8388608;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "state" TEXT NOT NULL DEFAULT 'RECEIVING';
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "packagePath" TEXT;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "packageKeyEnc" TEXT;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "manifestSummary" JSONB;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "progress" JSONB;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "result" JSONB;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "error" TEXT;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "failingStep" TEXT;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "snapshotBackupId" TEXT;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "createdById" TEXT;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "MigrationImport" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS "MigrationUploadChunk" (
    "id" TEXT PRIMARY KEY,
    "importId" TEXT NOT NULL,
    "index" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "path" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "MigrationUploadChunk" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "MigrationUploadChunk" ADD COLUMN IF NOT EXISTS "importId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationUploadChunk" ADD COLUMN IF NOT EXISTS "index" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "MigrationUploadChunk" ADD COLUMN IF NOT EXISTS "sha256" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationUploadChunk" ADD COLUMN IF NOT EXISTS "bytes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "MigrationUploadChunk" ADD COLUMN IF NOT EXISTS "path" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationUploadChunk" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS "MigrationRedirect" (
    "id" TEXT PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "fromPath" TEXT NOT NULL,
    "toPath" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "MigrationRedirect" ADD COLUMN IF NOT EXISTS "id" TEXT;
ALTER TABLE "MigrationRedirect" ADD COLUMN IF NOT EXISTS "jobId" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationRedirect" ADD COLUMN IF NOT EXISTS "fromPath" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationRedirect" ADD COLUMN IF NOT EXISTS "toPath" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MigrationRedirect" ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX IF NOT EXISTS "MigrationIdentity_instanceId_key" ON "MigrationIdentity"("instanceId");
CREATE INDEX IF NOT EXISTS "MigrationSession_state_idx" ON "MigrationSession"("state");
CREATE INDEX IF NOT EXISTS "MigrationSession_codeHash_idx" ON "MigrationSession"("codeHash");
CREATE INDEX IF NOT EXISTS "MigrationSession_createdAt_idx" ON "MigrationSession"("createdAt");
CREATE INDEX IF NOT EXISTS "MigrationImport_state_idx" ON "MigrationImport"("state");
CREATE INDEX IF NOT EXISTS "MigrationImport_createdAt_idx" ON "MigrationImport"("createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "MigrationUploadChunk_import_index_key" ON "MigrationUploadChunk"("importId", "index");
CREATE INDEX IF NOT EXISTS "MigrationRedirect_jobId_idx" ON "MigrationRedirect"("jobId");

-- FK added guarded so a drifted pre-existing table cannot fail the deploy.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MigrationUploadChunk_importId_fkey') THEN
    ALTER TABLE "MigrationUploadChunk" ADD CONSTRAINT "MigrationUploadChunk_importId_fkey"
      FOREIGN KEY ("importId") REFERENCES "MigrationImport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
