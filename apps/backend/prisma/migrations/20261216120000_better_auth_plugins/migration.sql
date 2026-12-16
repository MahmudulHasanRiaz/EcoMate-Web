-- Phase 3 (auth) expand migration: Better Auth twoFactor / emailOTP /
-- phoneNumber plugin schema.
--
-- Additive only: new nullable/defaulted columns, one new table, new
-- indexes. No existing column is altered or dropped, no data is
-- rewritten here (the credential backfill is a boot job), so a plain
-- redeploy applies it via `prisma migrate deploy` with no manual step
-- and the prior image keeps working against this schema (rollback =
-- redeploy prior image; see rollback.sql for the optional DDL undo).
-- IF NOT EXISTS guards keep the migration redeploy-safe if a previous
-- attempt partially applied.

-- betterAuthUser plugin fields (table "better_auth_users")
ALTER TABLE "better_auth_users" ADD COLUMN IF NOT EXISTS "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "better_auth_users" ADD COLUMN IF NOT EXISTS "phoneNumber" TEXT;
ALTER TABLE "better_auth_users" ADD COLUMN IF NOT EXISTS "phoneNumberVerified" BOOLEAN NOT NULL DEFAULT false;

-- One phone number = one login identity. All pre-existing rows are
-- NULL here, and Postgres unique indexes never collide on NULL.
CREATE UNIQUE INDEX IF NOT EXISTS "better_auth_users_phoneNumber_key" ON "better_auth_users"("phoneNumber");

-- twoFactor plugin table
CREATE TABLE IF NOT EXISTS "twoFactor" (
    "id" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "backupCodes" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT true,
    "failedVerificationCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),

    CONSTRAINT "twoFactor_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "twoFactor_secret_idx" ON "twoFactor"("secret");
CREATE INDEX IF NOT EXISTS "twoFactor_userId_idx" ON "twoFactor"("userId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'twoFactor_userId_fkey'
    ) THEN
        ALTER TABLE "twoFactor"
            ADD CONSTRAINT "twoFactor_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "better_auth_users"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- Lookup indexes the BA adapter / backfill rely on (previously absent).
CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "session"("userId");
CREATE INDEX IF NOT EXISTS "account_userId_idx" ON "account"("userId");
CREATE INDEX IF NOT EXISTS "account_providerId_accountId_idx" ON "account"("providerId", "accountId");
CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "verification"("identifier");
