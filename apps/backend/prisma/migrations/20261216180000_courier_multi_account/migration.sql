-- Phase 4 WS-C (P9 courier multi-account + P10 settlement tagging):
-- expand migration.
--
-- Additive only: new nullable/defaulted columns, one new table, new
-- indexes, and ONE primary-key widening (CourierAuthToken courier ->
-- courier+accountId, existing rows backfilled accountId='' = legacy).
-- No existing column is dropped or retyped, no credential data is
-- copied or rewritten: the legacy CourierCredentials single row stays
-- the default account conceptually while CourierCredentialSet is empty,
-- and existing Steadfast sets become accounts in place (enabled/mode
-- default true/'production', credentialsEnc NULL = dual columns rule).
-- A plain redeploy applies this via `prisma migrate deploy` with no
-- manual step. IF NOT EXISTS / DO-block guards keep it redeploy-safe
-- if a previous attempt partially applied. Rollback = redeploy prior
-- image (it ignores every addition except the token PK widening, which
-- it tolerates: see rollback.sql header). probe.sql is read-only
-- verification, run manually before/after on demo.

-- 1. CourierCredentialSet becomes the all-courier account table.
ALTER TABLE "CourierCredentialSet" ADD COLUMN IF NOT EXISTS "enabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "CourierCredentialSet" ADD COLUMN IF NOT EXISTS "mode" TEXT NOT NULL DEFAULT 'production';
ALTER TABLE "CourierCredentialSet" ADD COLUMN IF NOT EXISTS "credentialsEnc" TEXT;
CREATE INDEX IF NOT EXISTS "CourierCredentialSet_courier_isDefault_idx"
    ON "CourierCredentialSet"("courier", "isDefault");

-- 2. Channel assignments (one channel -> one account per courier).
CREATE TABLE IF NOT EXISTS "CourierChannelAssignment" (
    "id" TEXT NOT NULL,
    "courier" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "channelKind" TEXT NOT NULL,
    "channelRefId" TEXT NOT NULL,
    "channelName" TEXT,
    "separateStoreShopId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CourierChannelAssignment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CourierChannelAssignment_courier_channelKind_channelRefId_key"
    ON "CourierChannelAssignment"("courier", "channelKind", "channelRefId");
CREATE INDEX IF NOT EXISTS "CourierChannelAssignment_courier_idx"
    ON "CourierChannelAssignment"("courier");
CREATE INDEX IF NOT EXISTS "CourierChannelAssignment_accountId_idx"
    ON "CourierChannelAssignment"("accountId");
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'CourierChannelAssignment_accountId_fkey'
    ) THEN
        ALTER TABLE "CourierChannelAssignment"
            ADD CONSTRAINT "CourierChannelAssignment_accountId_fkey"
            FOREIGN KEY ("accountId") REFERENCES "CourierCredentialSet"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- 3. Dispatch: Store/Shop ID actually used at booking (settlement tag
--    credentialSetId already exists from the Steadfast-sets slice).
ALTER TABLE "Dispatch" ADD COLUMN IF NOT EXISTS "courierStoreShopId" TEXT;

-- 4. Settlement per-account tagging (null = legacy/default/unknown).
ALTER TABLE "CourierSettlementInvoice" ADD COLUMN IF NOT EXISTS "credentialSetId" TEXT;
ALTER TABLE "CourierSettlementRow" ADD COLUMN IF NOT EXISTS "credentialSetId" TEXT;
CREATE INDEX IF NOT EXISTS "CourierSettlementRow_credentialSetId_idx"
    ON "CourierSettlementRow"("credentialSetId");
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'CourierSettlementInvoice_credentialSetId_fkey'
    ) THEN
        ALTER TABLE "CourierSettlementInvoice"
            ADD CONSTRAINT "CourierSettlementInvoice_credentialSetId_fkey"
            FOREIGN KEY ("credentialSetId") REFERENCES "CourierCredentialSet"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'CourierSettlementRow_credentialSetId_fkey'
    ) THEN
        ALTER TABLE "CourierSettlementRow"
            ADD CONSTRAINT "CourierSettlementRow_credentialSetId_fkey"
            FOREIGN KEY ("credentialSetId") REFERENCES "CourierCredentialSet"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- 5. CourierAuthToken: per-account OAuth tokens. Widen PK
--    (courier) -> (courier, accountId); '' = legacy single row.
--    Guarded so a re-run after partial application is a no-op.
ALTER TABLE "CourierAuthToken" ADD COLUMN IF NOT EXISTS "accountId" TEXT NOT NULL DEFAULT '';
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
    IF pk_cols = 'courier' THEN
        ALTER TABLE "CourierAuthToken" DROP CONSTRAINT "CourierAuthToken_pkey";
        ALTER TABLE "CourierAuthToken"
            ADD CONSTRAINT "CourierAuthToken_pkey" PRIMARY KEY ("courier", "accountId");
    END IF;
END $$;
