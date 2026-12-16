-- Phase 4 M16 probe — run on demo after redeploy (read-only).
-- Expect: column+table exist; backfill counts plausible
-- (products/branding >0 when attachments exist, root = unattached);
-- no folder deeper than 5 or with a reserved first segment.
SELECT column_name, data_type, column_default, is_nullable
FROM information_schema.columns
WHERE table_name = 'Media' AND column_name = 'folder';

SELECT to_regclass('"MediaFolder"') AS media_folder_table;

SELECT "folder", COUNT(*) AS rows
FROM "Media" GROUP BY "folder" ORDER BY rows DESC LIMIT 20;

SELECT COUNT(*) AS too_deep_or_reserved
FROM "Media"
WHERE array_length(string_to_array("folder", '/'), 1) > 5
   OR split_part("folder", '/', 1) IN
      ('t','tenants','uploads','api','derivatives','backups',
       'courier-settlement','private-local','private-r2');

SELECT COUNT(*) AS custom_folders FROM "MediaFolder";
-- URL forms in the wild (stability check): legacy vs new stable.
SELECT
  COUNT(*) FILTER (WHERE "url" LIKE '/uploads/%') AS legacy_uploads,
  COUNT(*) FILTER (WHERE "url" LIKE '/api/files?key=%') AS stable_files,
  COUNT(*) FILTER (WHERE "url" LIKE 'http%') AS absolute_legacy
FROM "Media";
