-- Rollback for 20261216170000_marketing_product_assignment_byo_oauth.
-- Normal rollback = redeploy the prior image and LEAVE this table
-- (additive; old code ignores it, assignments survive a re-upgrade).
-- Run this only for permanent abandonment — it drops all product
-- assignments. BYO credentials (encrypted SystemSetting row
-- marketing_oauth_apps) are intentionally NOT deleted here; remove
-- manually only if abandoning BYO connect for good.
DROP TABLE IF EXISTS "MarketingProductAssignment";
