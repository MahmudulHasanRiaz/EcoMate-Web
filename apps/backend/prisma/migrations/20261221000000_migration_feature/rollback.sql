-- Rollback: drop migration-feature tables (expand-only change;
-- previous app version ignores them, so redeploying prior image is
-- the normal rollback — this file is for full removal).
DROP TABLE IF EXISTS "MigrationUploadChunk";
DROP TABLE IF EXISTS "MigrationRedirect";
DROP TABLE IF EXISTS "MigrationImport";
DROP TABLE IF EXISTS "MigrationSession";
DROP TABLE IF EXISTS "MigrationIdentity";
-- Change-capture objects are runtime-created per session and removed
-- by the service; drop leftovers if present:
DROP TABLE IF EXISTS "migration_change_log";
