-- Rollback for 20261216120000_better_auth_plugins.
--
-- FAST ROLLBACK DOES NOT NEED THIS FILE: redeploy the prior image and
-- leave this schema in place — every addition is nullable/defaulted or
-- a new table, so the old code ignores it, legacy passwords and
-- sessions keep working, and re-deploying Phase 3 later reuses the
-- backfilled credential rows.
--
-- Run this only for a deliberate, permanent abandonment of Phase 3.
-- It is destructive to Phase-3 data only: 2FA enrolments (twoFactor
-- table), BA phone-number identity/verification
-- are lost. It does NOT touch UserProfile.password, credential account
-- rows created by the backfill (harmless leftovers the old code never
-- reads), sessions, or any client data.
--
-- Order matters: FK/table first, then indexes, then columns.

DROP TABLE IF EXISTS "twoFactor";

DROP INDEX IF EXISTS "verification_identifier_idx";
DROP INDEX IF EXISTS "account_providerId_accountId_idx";
DROP INDEX IF EXISTS "account_userId_idx";
DROP INDEX IF EXISTS "session_userId_idx";
DROP INDEX IF EXISTS "better_auth_users_phoneNumber_key";

ALTER TABLE "better_auth_users" DROP COLUMN IF EXISTS "phoneNumberVerified";
ALTER TABLE "better_auth_users" DROP COLUMN IF EXISTS "phoneNumber";
ALTER TABLE "better_auth_users" DROP COLUMN IF EXISTS "twoFactorEnabled";
