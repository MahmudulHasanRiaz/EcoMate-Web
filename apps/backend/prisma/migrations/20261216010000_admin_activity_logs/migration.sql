-- Total Activity Logs (admin_activity_logs micro add-on), ported from
-- multi-tenant EcoMate without the tenant layer. Additive only: one new
-- table + indexes; no existing table is touched. Applies automatically
-- via `prisma migrate deploy` on redeploy.
CREATE TABLE "AdminActivityLog" (
    "id" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorName" TEXT NOT NULL,
    "actorEmail" TEXT,
    "actorRole" TEXT,
    "action" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "entityType" TEXT,
    "entityId" TEXT,
    "entityLabel" TEXT,
    "summary" TEXT NOT NULL,
    "method" TEXT,
    "path" TEXT,
    "statusCode" INTEGER,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminActivityLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AdminActivityLog_createdAt_idx" ON "AdminActivityLog"("createdAt");
CREATE INDEX "AdminActivityLog_actorUserId_createdAt_idx" ON "AdminActivityLog"("actorUserId", "createdAt");
CREATE INDEX "AdminActivityLog_category_createdAt_idx" ON "AdminActivityLog"("category", "createdAt");
CREATE INDEX "AdminActivityLog_entityType_entityId_idx" ON "AdminActivityLog"("entityType", "entityId");

-- Search (summary/actorName contains, case-insensitive) — trigram GIN,
-- same pattern as Order search indexes. pg_trgm is already installed by
-- earlier migrations; IF NOT EXISTS keeps this migration self-contained
-- on a fresh database too.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "AdminActivityLog_summary_trgm_idx" ON "AdminActivityLog" USING GIN ("summary" gin_trgm_ops);
CREATE INDEX "AdminActivityLog_actorName_trgm_idx" ON "AdminActivityLog" USING GIN ("actorName" gin_trgm_ops);
