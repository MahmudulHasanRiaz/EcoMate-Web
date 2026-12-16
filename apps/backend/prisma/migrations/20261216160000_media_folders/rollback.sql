-- Rollback for 20261216160000_media_folders — ONLY for permanent
-- abandonment. Normal rollback is redeploying the prior image and
-- leaving this additive schema in place (old code ignores it;
-- folder organisation is preserved for re-upgrade).
-- Running this loses folder organisation only — no media rows,
-- files, or URLs are touched.
DROP TABLE IF EXISTS "MediaFolder";
DROP INDEX IF EXISTS "Media_folder_idx";
ALTER TABLE "Media" DROP COLUMN IF EXISTS "folder";
