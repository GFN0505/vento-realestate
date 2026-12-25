-- Ask brick 1 (plan §3, decision 0070): the AI permission module, whose only action is View.
--
-- As in 0088: the migrator runs every pending migration in one transaction, and Postgres refuses
-- to use an enum value added in a transaction that hasn't committed ("unsafe use of new value").
-- 0094's backfill gives Owner, Admin, Project manager and Finance the new `ai` value, so it would
-- fail when 0092–0094 deploy together. So this migration adds the value first and commits it,
-- then opens a new transaction for the rest of the run (the migrator's own COMMIT or ROLLBACK
-- closes it). What commits early is only the migrations before this one (complete, with their
-- journal rows) and the enum value. If anything after fails, the run stops with 0092 not
-- journalled, and running it again is safe: IF NOT EXISTS skips the value.
ALTER TYPE "public"."permission_module" ADD VALUE IF NOT EXISTS 'ai' BEFORE 'settings';
--> statement-breakpoint
COMMIT;
--> statement-breakpoint
BEGIN;
