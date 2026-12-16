-- Media Library folders (Phase 4 M16, 2026-12-16). Additive only:
-- auto-applies on redeploy (prisma migrate deploy), no manual step,
-- old code ignores both additions (rollback = prior image).
--
-- 1. `Media.folder`: logical folder path ('' = library root,
--    `products/summer-sale`, nested ≤5 enforced in app). DB default
--    so existing rows read as root until backfilled below.
-- 2. `MediaFolder`: client-created custom folders, so an empty
--    folder survives (folders derived only from Media rows would
--    vanish when emptied). Single-tenant: no tenant_id/RLS.
-- 3. Backfill: product/combo/category/variant attachments →
--    `products`; storefront attachments → `branding`. Unattached
--    rows stay at root (`general` in UI). Inbox attachments do not
--    exist yet (Phase 6) — new inbox uploads land under `inbox`.
-- Physical storage keys/URLs are NOT touched: folder is logical,
-- URL stability is preserved for every existing reference.

ALTER TABLE "Media" ADD COLUMN "folder" TEXT NOT NULL DEFAULT '';
CREATE INDEX "Media_folder_idx" ON "Media"("folder");

CREATE TABLE "MediaFolder" (
    "id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MediaFolder_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MediaFolder_path_key" ON "MediaFolder"("path");

UPDATE "Media" m SET "folder" = 'products'
WHERE EXISTS (
  SELECT 1 FROM "MediaAttachment" a
  WHERE a."mediaId" = m."id"
    AND a."entityType" IN ('product', 'combo', 'category', 'variant')
);
UPDATE "Media" m SET "folder" = 'branding'
WHERE m."folder" = ''
  AND EXISTS (
    SELECT 1 FROM "MediaAttachment" a
    WHERE a."mediaId" = m."id" AND a."entityType" = 'storefront'
  );
