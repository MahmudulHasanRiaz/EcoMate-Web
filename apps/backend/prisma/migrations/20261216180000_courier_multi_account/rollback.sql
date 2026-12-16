-- Rollback for 20261216180000_courier_multi_account.
--
-- FAST ROLLBACK DOES NOT NEED THIS FILE: redeploy the prior image and
-- leave this schema in place. Every addition is nullable/defaulted or a
-- new table, so old code ignores it. The one structural change, the
-- CourierAuthToken PK widening (courier -> courier+accountId), is
-- tolerated by the prior image: its upsert/findUnique on { courier }
-- still resolves (Prisma client generated against the old schema sends
-- WHERE courier = ?; the extra accountId='' column is invisible to it),
-- and legacy token rows keep working. New per-account token rows
-- (accountId <> '') are simply never read by old code.
--
-- Run this only for a deliberate, permanent abandonment of Phase 4 WS-C.
-- It is destructive to WS-C data only: channel assignments, account
-- credential bags for non-Steadfast couriers (credentialsEnc), account
-- enabled/mode, dispatch Store/Shop tags, settlement account tags and
-- per-account OAuth tokens are lost. It does NOT touch
-- CourierCredentials (legacy single account), Steadfast sets' dual
-- columns, Dispatch rows, settlement rows/invoices, or any order data.
-- Existing single-account shops return to exactly their pre-WS-C state.
--
-- Order matters: FKs/table first, then indexes, then columns, PK last.

DROP TABLE IF EXISTS "CourierChannelAssignment";

ALTER TABLE "CourierSettlementInvoice"
    DROP CONSTRAINT IF EXISTS "CourierSettlementInvoice_credentialSetId_fkey";
ALTER TABLE "CourierSettlementRow"
    DROP CONSTRAINT IF EXISTS "CourierSettlementRow_credentialSetId_fkey";
DROP INDEX IF EXISTS "CourierSettlementRow_credentialSetId_idx";
ALTER TABLE "CourierSettlementRow" DROP COLUMN IF EXISTS "credentialSetId";
ALTER TABLE "CourierSettlementInvoice" DROP COLUMN IF EXISTS "credentialSetId";

ALTER TABLE "Dispatch" DROP COLUMN IF EXISTS "courierStoreShopId";

DROP INDEX IF EXISTS "CourierCredentialSet_courier_isDefault_idx";
ALTER TABLE "CourierCredentialSet" DROP COLUMN IF EXISTS "credentialsEnc";
ALTER TABLE "CourierCredentialSet" DROP COLUMN IF EXISTS "mode";
ALTER TABLE "CourierCredentialSet" DROP COLUMN IF EXISTS "enabled";

-- Token table: drop per-account rows first (they cannot survive the
-- narrow PK), then restore PK (courier), then drop the column.
DELETE FROM "CourierAuthToken" WHERE "accountId" <> '';
DO $$
DECLARE
    pk_cols TEXT;
BEGIN
    SELECT string_agg(a.attname, ',' ORDER BY k.ord)
      INTO pk_cols
      FROM pg_constraint c
      JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
     WHERE c.conrelid = '"CourierAuthToken"'::regclass AND c.contype = 'p';
    IF pk_cols = 'courier,accountId' THEN
        ALTER TABLE "CourierAuthToken" DROP CONSTRAINT "CourierAuthToken_pkey";
        ALTER TABLE "CourierAuthToken"
            ADD CONSTRAINT "CourierAuthToken_pkey" PRIMARY KEY ("courier");
    END IF;
END $$;
ALTER TABLE "CourierAuthToken" DROP COLUMN IF EXISTS "accountId";
