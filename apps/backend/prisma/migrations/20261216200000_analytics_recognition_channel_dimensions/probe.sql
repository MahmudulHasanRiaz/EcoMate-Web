-- Phase 5 WS-A probe (READ-ONLY). Run on demo BEFORE deploy (baseline)
-- and AFTER deploy + backfill drain (verification).
-- Pre-deploy: query 1 succeeds; queries 2+ fail with "column does not
-- exist" — that failure IS the baseline proof.
-- Post-deploy: all succeed; after the boot backfill drains,
-- unstamped = 0 and every row carries salesChannelType.

-- 1. Baseline order volume by legacy channel (must not shrink).
SELECT "salesChannel", count(*) AS orders FROM "Order" GROUP BY 1 ORDER BY 1;

-- 2. Backfill progress (unstamped must reach 0 with no manual step).
SELECT count(*) AS orders,
       count("analyticsBackfilledAt") AS stamped,
       count(*) - count("analyticsBackfilledAt") AS unstamped,
       count("salesChannelType") AS with_channel_type,
       count("marketingChannel") AS with_marketing,
       count("showroomId") AS with_showroom,
       count("revenueDate") AS recognised,
       count("firstDeliveredAt") AS first_delivered
  FROM "Order";

-- 3. Dimension distribution.
SELECT "salesChannelType", "marketingChannel", count(*) AS orders
  FROM "Order" GROUP BY 1, 2 ORDER BY 1, 2;

-- 4. Recognition source distribution.
SELECT "revenueDateSource", count(*) AS orders FROM "Order" GROUP BY 1;

-- 5. Invariants (each must return 0):
-- 5a. stamped row without a channel type
SELECT count(*) AS bad FROM "Order"
 WHERE "analyticsBackfilledAt" IS NOT NULL AND "salesChannelType" IS NULL;
-- 5b. revenueDate set without a source (or vice versa)
SELECT count(*) AS bad FROM "Order"
 WHERE ("revenueDate" IS NULL) <> ("revenueDateSource" IS NULL);
-- 5c. showroom pointing at a non-showroom warehouse
SELECT count(*) AS bad FROM "Order" o JOIN "Warehouse" w ON w.id = o."showroomId"
 WHERE w.type <> 'showroom';
-- 5d. firstDeliveredAt after revenueDate on timeline-sourced rows
SELECT count(*) AS bad FROM "Order"
 WHERE "revenueDateSource" = 'timeline'
   AND "firstDeliveredAt" > "revenueDate";
