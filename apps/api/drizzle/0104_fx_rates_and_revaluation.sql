-- Finance slice 7 PR 1 (plan §3, decisions 0077 and 0078): the organization's FX rates, and
-- revaluation runs with their stored inputs, per company. The guards, the rewritten source-event
-- check for the two new ledger sources and the opening revaluation's date rule are in 0105.
--
-- As 0092: the migrator runs every pending migration in one transaction, and Postgres refuses to
-- use an enum value added in a transaction that hasn't committed. 0105 names the new
-- `ledger_source` values, so they are added and committed first, then a new transaction opens for
-- the rest of the run. IF NOT EXISTS makes a rerun after a later failure safe. Three new, empty
-- tables; three small partial indexes on receipts, refund payments and sales (the "used" lookups);
-- no existing row changes. Each index build holds SHARE on its table (writes wait, reads don't)
-- until the migrator commits. Pre-deploy: if `select count(*) from receipts`, `refund_payments` or
-- `subscriptions` is over 1M rows, build those three indexes CONCURRENTLY by hand first, with the
-- same names; they are CREATE INDEX IF NOT EXISTS here, so this file then skips them.
ALTER TYPE "public"."ledger_source" ADD VALUE IF NOT EXISTS 'fx_revaluation';
--> statement-breakpoint
ALTER TYPE "public"."ledger_source" ADD VALUE IF NOT EXISTS 'opening_revaluation';
--> statement-breakpoint
COMMIT;
--> statement-breakpoint
BEGIN;
--> statement-breakpoint
CREATE TYPE "public"."fx_revaluation_kind" AS ENUM('month_end', 'start');--> statement-breakpoint
CREATE TABLE "fx_rates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"rate_date" date NOT NULL,
	"rate" numeric(18, 6) NOT NULL,
	"source" "fx_rate_source" NOT NULL,
	"note" text,
	"entered_by_user_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by_user_id" uuid,
	"withdraw_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fx_rates_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "fx_rates_currency" CHECK ("fx_rates"."currency" in ('USD', 'GBP', 'EUR')),
	CONSTRAINT "fx_rates_rate_positive" CHECK ("fx_rates"."rate" <> 'NaN' and "fx_rates"."rate" > 0),
	CONSTRAINT "fx_rates_withdrawn_together" CHECK (("fx_rates"."withdrawn_at" is null) = ("fx_rates"."withdrawn_by_user_id" is null)
        and ("fx_rates"."withdrawn_at" is null) = ("fx_rates"."withdraw_reason" is null)),
	CONSTRAINT "fx_rates_withdraw_reason" CHECK ("fx_rates"."withdraw_reason" is null or char_length("fx_rates"."withdraw_reason") between 3 and 300),
	CONSTRAINT "fx_rates_note" CHECK ("fx_rates"."note" is null or char_length("fx_rates"."note") between 1 and 200),
	CONSTRAINT "fx_rates_version_positive" CHECK ("fx_rates"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "fx_revaluation_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"revaluation_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"account_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"subscription_id" uuid,
	"contact_id" uuid,
	"project_id" uuid,
	"collection_account_id" uuid,
	"currency_balance" numeric(14, 2) NOT NULL,
	"carrying_ngn" numeric(14, 2) NOT NULL,
	"fx_rate_id" uuid NOT NULL,
	"fx_rate" numeric(18, 6) NOT NULL,
	"fx_rate_source" "fx_rate_source" NOT NULL,
	"fx_rate_date" date NOT NULL,
	"new_ngn" numeric(14, 2) NOT NULL,
	"difference_ngn" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fx_revaluation_lines_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "fx_revaluation_lines_position_unique" UNIQUE("organization_id","revaluation_id","position"),
	CONSTRAINT "fx_revaluation_lines_unit_unique" UNIQUE NULLS NOT DISTINCT("organization_id","revaluation_id","account_id","currency","subscription_id"),
	CONSTRAINT "fx_revaluation_lines_currency" CHECK ("fx_revaluation_lines"."currency" in ('USD', 'GBP', 'EUR')),
	CONSTRAINT "fx_revaluation_lines_position" CHECK ("fx_revaluation_lines"."position" between 1 and 5000),
	CONSTRAINT "fx_revaluation_lines_numbers" CHECK ("fx_revaluation_lines"."currency_balance" <> 'NaN' and "fx_revaluation_lines"."carrying_ngn" <> 'NaN' and "fx_revaluation_lines"."fx_rate" <> 'NaN'
        and "fx_revaluation_lines"."new_ngn" <> 'NaN' and "fx_revaluation_lines"."difference_ngn" <> 'NaN' and "fx_revaluation_lines"."fx_rate" > 0),
	CONSTRAINT "fx_revaluation_lines_new_ngn" CHECK ("fx_revaluation_lines"."new_ngn" = round("fx_revaluation_lines"."currency_balance" * "fx_revaluation_lines"."fx_rate", 2)),
	CONSTRAINT "fx_revaluation_lines_difference" CHECK ("fx_revaluation_lines"."difference_ngn" = "fx_revaluation_lines"."new_ngn" - "fx_revaluation_lines"."carrying_ngn"),
	CONSTRAINT "fx_revaluation_lines_unit" CHECK (("fx_revaluation_lines"."subscription_id" is null) <> ("fx_revaluation_lines"."collection_account_id" is null)
        and ("fx_revaluation_lines"."subscription_id" is not null or ("fx_revaluation_lines"."contact_id" is null and "fx_revaluation_lines"."project_id" is null)))
);
--> statement-breakpoint
CREATE TABLE "fx_revaluations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"kind" "fx_revaluation_kind" NOT NULL,
	"revalued_on" date NOT NULL,
	"posted_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fx_revaluations_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "fx_revaluations_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "fx_revaluations_month_end" CHECK ("fx_revaluations"."kind" <> 'month_end'
        or "fx_revaluations"."revalued_on" = (date_trunc('month', "fx_revaluations"."revalued_on") + interval '1 month - 1 day')::date)
);
--> statement-breakpoint
ALTER TABLE "fx_rates" ADD CONSTRAINT "fx_rates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_rates" ADD CONSTRAINT "fx_rates_entered_by_user_id_users_id_fk" FOREIGN KEY ("entered_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_rates" ADD CONSTRAINT "fx_rates_withdrawn_by_user_id_users_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_run_fk" FOREIGN KEY ("organization_id","entity_id","revaluation_id") REFERENCES "public"."fx_revaluations"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_account_fk" FOREIGN KEY ("organization_id","account_id") REFERENCES "public"."ledger_accounts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_rate_fk" FOREIGN KEY ("organization_id","fx_rate_id") REFERENCES "public"."fx_rates"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_bank_fk" FOREIGN KEY ("organization_id","collection_account_id") REFERENCES "public"."collection_accounts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_project_fk" FOREIGN KEY ("organization_id","project_id","entity_id") REFERENCES "public"."projects"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_posted_by_user_id_users_id_fk" FOREIGN KEY ("posted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_books_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."books_settings"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fx_rates_live_unique" ON "fx_rates" USING btree ("organization_id","currency","rate_date","source") WHERE "fx_rates"."withdrawn_at" is null;--> statement-breakpoint
CREATE INDEX "fx_rates_currency_date_idx" ON "fx_rates" USING btree ("organization_id","currency","rate_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "fx_rates_entered_by_idx" ON "fx_rates" USING btree ("entered_by_user_id");--> statement-breakpoint
CREATE INDEX "fx_rates_withdrawn_by_idx" ON "fx_rates" USING btree ("withdrawn_by_user_id");--> statement-breakpoint
CREATE INDEX "fx_revaluation_lines_run_idx" ON "fx_revaluation_lines" USING btree ("organization_id","revaluation_id");--> statement-breakpoint
CREATE INDEX "fx_revaluation_lines_rate_idx" ON "fx_revaluation_lines" USING btree ("organization_id","fx_rate_id");--> statement-breakpoint
CREATE INDEX "fx_revaluation_lines_account_idx" ON "fx_revaluation_lines" USING btree ("organization_id","account_id");--> statement-breakpoint
CREATE INDEX "fx_revaluation_lines_bank_idx" ON "fx_revaluation_lines" USING btree ("organization_id","collection_account_id") WHERE "fx_revaluation_lines"."collection_account_id" is not null;--> statement-breakpoint
CREATE INDEX "fx_revaluation_lines_project_idx" ON "fx_revaluation_lines" USING btree ("organization_id","project_id") WHERE "fx_revaluation_lines"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "fx_revaluations_history_idx" ON "fx_revaluations" USING btree ("organization_id","entity_id","revalued_on" DESC NULLS LAST,"created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "fx_revaluations_posted_by_idx" ON "fx_revaluations" USING btree ("posted_by_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "receipts_fx_rate_use_idx" ON "receipts" USING btree ("organization_id","currency","fx_rate_date") WHERE "receipts"."fx_rate" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "refund_payments_fx_rate_use_idx" ON "refund_payments" USING btree ("organization_id","currency","fx_rate_date") WHERE "refund_payments"."fx_rate" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscriptions_fx_rate_use_idx" ON "subscriptions" USING btree ("organization_id","currency","fx_rate_date") WHERE "subscriptions"."fx_rate" is not null;
