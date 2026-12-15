-- NAMI-CR-025: applied and verified on Supabase Production, as confirmed by the project owner.
-- Historical migration record, not a pending release step. DO NOT REAPPLY.
-- Production verification was reported by the owner; no Production SQL was run during RC preparation.
-- Extend the existing tables; preserve their ownership, grants, RLS and delivery ledger.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = public, pg_catalog;
ALTER TABLE "PushJobState" ADD COLUMN "checkpoint" TEXT NOT NULL DEFAULT '';
ALTER TABLE "PushJobState" ADD COLUMN "bookingStartedAt" TIMESTAMP(3);
-- Affects only future inserts. No UPDATE of any saved preference, including true/false.
ALTER TABLE "NotificationPreference" ALTER COLUMN "activityReminders" SET DEFAULT false;
COMMIT;
