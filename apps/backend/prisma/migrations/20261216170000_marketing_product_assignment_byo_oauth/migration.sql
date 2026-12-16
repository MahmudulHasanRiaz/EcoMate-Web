-- Phase 4 WS-B (M17): marketing product assignment + BYO OAuth.
-- Additive only (Boss Q-S2): one new table, no changes to existing
-- tables/rows. BYO app credentials need no schema — they live in one
-- encrypted SystemSetting row (marketing_oauth_apps), created at
-- runtime on first save. Auto-applies on redeploy via the existing
-- boot-time migrate step; no manual step for existing clients.
--
-- Marketing product assignment at campaign / ad-set / ad level
-- (Boss 2026-12-09). Exactly one entity FK is set, matching `level`.
-- Single-tenant adaptation of MT 20261209120000: no tenant_id, no
-- RLS/tenant trigger.
CREATE TABLE "MarketingProductAssignment" (
    "id" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "campaignId" TEXT,
    "adSetId" TEXT,
    "adId" TEXT,
    "productId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "confidence" DECIMAL(4,3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingProductAssignment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MarketingProductAssignment_level_check" CHECK (
        ("level" = 'campaign' AND "campaignId" IS NOT NULL AND "adSetId" IS NULL AND "adId" IS NULL)
        OR ("level" = 'adset' AND "adSetId" IS NOT NULL AND "campaignId" IS NULL AND "adId" IS NULL)
        OR ("level" = 'ad' AND "adId" IS NOT NULL AND "campaignId" IS NULL AND "adSetId" IS NULL)
    )
);

CREATE UNIQUE INDEX "MarketingProductAssignment_campaignId_productId_key"
    ON "MarketingProductAssignment"("campaignId", "productId");
CREATE UNIQUE INDEX "MarketingProductAssignment_adSetId_productId_key"
    ON "MarketingProductAssignment"("adSetId", "productId");
CREATE UNIQUE INDEX "MarketingProductAssignment_adId_productId_key"
    ON "MarketingProductAssignment"("adId", "productId");
CREATE INDEX "MarketingProductAssignment_productId_idx"
    ON "MarketingProductAssignment"("productId");
CREATE INDEX "MarketingProductAssignment_level_idx"
    ON "MarketingProductAssignment"("level");

ALTER TABLE "MarketingProductAssignment"
    ADD CONSTRAINT "MarketingProductAssignment_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MarketingProductAssignment"
    ADD CONSTRAINT "MarketingProductAssignment_adSetId_fkey"
    FOREIGN KEY ("adSetId") REFERENCES "MarketingAdSet"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MarketingProductAssignment"
    ADD CONSTRAINT "MarketingProductAssignment_adId_fkey"
    FOREIGN KEY ("adId") REFERENCES "MarketingAd"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
