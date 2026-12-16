-- Phase 6 WS-A probe (READ-ONLY). Before deploy: query 1 succeeds,
-- 2+ fail (tables absent = baseline). After: all succeed, counts 0 on
-- a fresh install until channels connect / website chat is enabled.

-- 1. Baseline: existing customer volume (must not shrink).
SELECT count(*) AS customers FROM "CustomerProfile";

-- 2. Inbox tables present (expect 11).
SELECT count(*) AS inbox_tables FROM pg_tables
 WHERE schemaname='public' AND tablename LIKE 'Inbox%';

-- 3. Row counts per channel/status (empty until configured).
SELECT channel, status, count(*) AS conversations,
       sum("unreadCount") AS unread
  FROM "InboxConversation" GROUP BY 1, 2 ORDER BY 1, 2;

-- 4. Invariants (each must return 0):
-- 4a. unread negative
SELECT count(*) AS bad FROM "InboxConversation" WHERE "unreadCount" < 0;
-- 4b. resolved without resolvedAt / open with resolvedAt
SELECT count(*) AS bad FROM "InboxConversation"
 WHERE (status = 'RESOLVED') <> ("resolvedAt" IS NOT NULL);
-- 4c. duplicate provider message in one thread
SELECT count(*) AS bad FROM (
  SELECT 1 FROM "InboxMessage" WHERE "externalMessageId" IS NOT NULL
   GROUP BY "conversationId", "externalMessageId" HAVING count(*) > 1) d;
-- 4d. connection with credentials but NOT_CONFIGURED
SELECT count(*) AS bad FROM "InboxChannelConnection"
 WHERE status = 'NOT_CONFIGURED' AND "accessTokenEnc" IS NOT NULL;
