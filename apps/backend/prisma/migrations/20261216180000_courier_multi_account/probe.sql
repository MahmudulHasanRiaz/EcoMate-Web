-- Phase 4 WS-C probe (READ-ONLY). Run on demo BEFORE deploy (baseline)
-- and AFTER deploy (verification). Every query must succeed; compare
-- counts: nothing pre-existing may shrink or change meaning.
--
-- Pre-deploy expectations: queries 1-2 succeed (tables exist today),
-- queries 3+ fail with "column/table does not exist" — that failure IS
-- the baseline proof the migration has not run yet.
-- Post-deploy expectations: all succeed; legacy token rows carry
-- accountId=''; existing Steadfast sets enabled=true mode='production'
-- credentialsEnc IS NULL; settlement tags all NULL until next import.

-- 1. Existing single-account state (the grandfather baseline).
SELECT courier, enabled, mode,
       ("apiKey" IS NOT NULL) AS has_api_key,
       ("webhookSecret" IS NOT NULL) AS has_webhook_secret
  FROM "CourierCredentials" ORDER BY courier;

-- 2. Existing Steadfast sets (become accounts in place).
SELECT courier, count(*) AS sets,
       count(*) FILTER (WHERE "isDefault") AS defaults
  FROM "CourierCredentialSet" GROUP BY courier ORDER BY courier;

-- 3. Post-deploy account columns.
SELECT courier, label, enabled, mode, "isDefault",
       ("credentialsEnc" IS NOT NULL) AS has_encrypted_bag
  FROM "CourierCredentialSet" ORDER BY courier, "isDefault" DESC, "createdAt";

-- 4. Channel assignments (empty until staff assign).
SELECT courier, "channelKind", "channelRefId", "channelName",
       "separateStoreShopId", "accountId"
  FROM "CourierChannelAssignment" ORDER BY courier, "channelKind";

-- 5. Token PK widening: legacy rows must be accountId=''.
SELECT courier, "accountId", ("refreshToken" IS NOT NULL) AS has_refresh,
       "expiresAt"
  FROM "CourierAuthToken" ORDER BY courier, "accountId";

SELECT conname, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint
 WHERE conrelid = '"CourierAuthToken"'::regclass AND contype = 'p';

-- 6. Dispatch / settlement tags (NULL = legacy until new bookings/imports).
SELECT count(*) AS dispatches,
       count("credentialSetId") AS account_tagged,
       count("courierStoreShopId") AS store_shop_tagged
  FROM "Dispatch";
SELECT count(*) AS invoices, count("credentialSetId") AS account_tagged
  FROM "CourierSettlementInvoice";
SELECT count(*) AS rows, count("credentialSetId") AS account_tagged
  FROM "CourierSettlementRow";

-- 7. Invariant: at most one default per courier (must return 0 rows).
SELECT courier, count(*) AS defaults
  FROM "CourierCredentialSet" WHERE "isDefault"
 GROUP BY courier HAVING count(*) > 1;

-- 8. Invariant: no assignment points at another courier's account
--    (must return 0 rows).
SELECT a.id, a.courier AS assignment_courier, s.courier AS account_courier
  FROM "CourierChannelAssignment" a
  JOIN "CourierCredentialSet" s ON s.id = a."accountId"
 WHERE s.courier <> a.courier;
