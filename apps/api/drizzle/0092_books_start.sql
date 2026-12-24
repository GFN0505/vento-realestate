-- Finance slice 3 PR 1 (plan §3, decisions 0057, 0064 and 0068): books settings gain VAT on
-- costs, a version and the catch-up's progress; opening balances and their typed lines; one undo
-- per imported opening. The guards, the source-event pair for `undone_covered` and the default
-- approval rule are in 0093.
--
-- As 0088: the migrator runs every pending migration in one transaction, and Postgres refuses to
-- use an enum value added in a transaction that hasn't committed. The `one_undo` indexes below
-- (and 0093's check) name `undone_covered`, so the value is added and committed first, then a new
-- transaction opens for the rest of the run. IF NOT EXISTS makes a rerun after a later failure
-- safe. No company has started its books in production, so the ledger tables are empty and
-- books_settings holds only unstarted rows; the new columns have constant defaults (no rewrite).
ALTER TYPE "public"."ledger_event" ADD VALUE IF NOT EXISTS 'undone_covered';
--> statement-breakpoint
COMMIT;
--> statement-breakpoint
BEGIN;
--> statement-breakpoint
CREATE TYPE "public"."opening_status" AS ENUM('draft', 'sent', 'posted');--> statement-breakpoint
CREATE TYPE "public"."vat_on_costs" AS ENUM('add_to_cost', 'claim_back');--> statement-breakpoint
CREATE TABLE "opening_balance_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"opening_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"account_id" uuid NOT NULL,
	"debit" numeric(14, 2) DEFAULT '0' NOT NULL,
	"credit" numeric(14, 2) DEFAULT '0' NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"currency_amount" numeric(14, 2) NOT NULL,
	"fx_rate" numeric(18, 6),
	"fx_rate_source" "fx_rate_source",
	"fx_rate_date" date,
	"project_id" uuid,
	"counterparty_entity_id" uuid,
	"memo" text,
	"file_row" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opening_balance_lines_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "opening_balance_lines_position_unique" UNIQUE("opening_id","position"),
	CONSTRAINT "opening_balance_lines_position" CHECK ("opening_balance_lines"."position" >= 1),
	CONSTRAINT "opening_balance_lines_one_side" CHECK ("opening_balance_lines"."debit" <> 'NaN' and "opening_balance_lines"."credit" <> 'NaN' and "opening_balance_lines"."currency_amount" <> 'NaN'
        and (("opening_balance_lines"."debit" > 0 and "opening_balance_lines"."credit" = 0) or ("opening_balance_lines"."credit" > 0 and "opening_balance_lines"."debit" = 0))),
	CONSTRAINT "opening_balance_lines_currency" CHECK ("opening_balance_lines"."currency" in ('NGN', 'USD', 'GBP', 'EUR')),
	CONSTRAINT "opening_balance_lines_fx_together" CHECK (("opening_balance_lines"."fx_rate" is null) = ("opening_balance_lines"."fx_rate_source" is null)
        and ("opening_balance_lines"."fx_rate" is null) = ("opening_balance_lines"."fx_rate_date" is null)
        and ("opening_balance_lines"."fx_rate" is null or ("opening_balance_lines"."fx_rate" <> 'NaN' and "opening_balance_lines"."fx_rate" > 0))),
	CONSTRAINT "opening_balance_lines_amounts" CHECK (case when "opening_balance_lines"."currency" = 'NGN'
          then "opening_balance_lines"."fx_rate" is null and "opening_balance_lines"."currency_amount" = "opening_balance_lines"."debit" - "opening_balance_lines"."credit"
          else "opening_balance_lines"."fx_rate" is not null and sign("opening_balance_lines"."currency_amount") = sign("opening_balance_lines"."debit" - "opening_balance_lines"."credit")
            and "opening_balance_lines"."debit" + "opening_balance_lines"."credit" = round(abs("opening_balance_lines"."currency_amount") * "opening_balance_lines"."fx_rate", 2)
        end),
	CONSTRAINT "opening_balance_lines_counterparty_other" CHECK ("opening_balance_lines"."counterparty_entity_id" is distinct from "opening_balance_lines"."entity_id"),
	CONSTRAINT "opening_balance_lines_memo" CHECK ("opening_balance_lines"."memo" is null or char_length("opening_balance_lines"."memo") between 1 and 200),
	CONSTRAINT "opening_balance_lines_file_row" CHECK ("opening_balance_lines"."file_row" is null or "opening_balance_lines"."file_row" >= 1)
);
--> statement-breakpoint
CREATE TABLE "opening_balances" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"round" smallint NOT NULL,
	"status" "opening_status" DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"start_on" date,
	"fingerprint" char(64),
	"counted_grn_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"total_debits" numeric(14, 2),
	"sent_at" timestamp with time zone,
	"sent_by_user_id" uuid,
	"approval_request_id" uuid,
	"last_approval_request_id" uuid,
	"entry_id" uuid,
	"posted_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opening_balances_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "opening_balances_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "opening_balances_round_unique" UNIQUE("organization_id","entity_id","round"),
	CONSTRAINT "opening_balances_round" CHECK ("opening_balances"."round" >= 1),
	CONSTRAINT "opening_balances_version_positive" CHECK ("opening_balances"."version" >= 1),
	CONSTRAINT "opening_balances_total" CHECK ("opening_balances"."total_debits" is null or ("opening_balances"."total_debits" <> 'NaN' and "opening_balances"."total_debits" >= 0)),
	CONSTRAINT "opening_balances_status" CHECK (case "opening_balances"."status"
        when 'draft' then "opening_balances"."sent_at" is null and "opening_balances"."sent_by_user_id" is null
          and "opening_balances"."approval_request_id" is null and "opening_balances"."start_on" is null and "opening_balances"."fingerprint" is null
          and "opening_balances"."total_debits" is null and "opening_balances"."entry_id" is null and "opening_balances"."posted_at" is null
        when 'sent' then "opening_balances"."sent_at" is not null and "opening_balances"."sent_by_user_id" is not null
          and "opening_balances"."start_on" is not null and "opening_balances"."total_debits" is not null
          and "opening_balances"."entry_id" is null and "opening_balances"."posted_at" is null
        else "opening_balances"."entry_id" is not null and "opening_balances"."posted_at" is not null and "opening_balances"."start_on" is not null
          and "opening_balances"."sent_at" is not null and "opening_balances"."total_debits" is not null
      end),
	CONSTRAINT "opening_balances_worked_out" CHECK (case when "opening_balances"."round" = 1
        then "opening_balances"."status" = 'draft' or "opening_balances"."fingerprint" is not null
        else "opening_balances"."fingerprint" is null and cardinality("opening_balances"."counted_grn_ids") = 0
      end),
	CONSTRAINT "opening_balances_fingerprint" CHECK ("opening_balances"."fingerprint" is null or "opening_balances"."fingerprint" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "books_settings" ADD COLUMN "vat_on_costs" "vat_on_costs" DEFAULT 'add_to_cost' NOT NULL;--> statement-breakpoint
ALTER TABLE "books_settings" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "books_settings" ADD COLUMN "catch_up_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "books_settings" ADD COLUMN "catch_up_total" integer;--> statement-breakpoint
ALTER TABLE "books_settings" ADD COLUMN "catch_up_done" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "books_settings" ADD COLUMN "catch_up_through" date;--> statement-breakpoint
ALTER TABLE "books_settings" ADD COLUMN "catch_up_finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "books_settings" ADD COLUMN "catch_up_stopped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "books_settings" ADD COLUMN "catch_up_stop" jsonb;--> statement-breakpoint
ALTER TABLE "opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_opening_fk" FOREIGN KEY ("organization_id","entity_id","opening_id") REFERENCES "public"."opening_balances"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_account_fk" FOREIGN KEY ("organization_id","entity_id","account_id") REFERENCES "public"."ledger_account_companies"("organization_id","entity_id","account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_project_fk" FOREIGN KEY ("organization_id","project_id","entity_id") REFERENCES "public"."projects"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance_lines" ADD CONSTRAINT "opening_balance_lines_counterparty_fk" FOREIGN KEY ("organization_id","counterparty_entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_sent_by_user_id_users_id_fk" FOREIGN KEY ("sent_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_last_request_fk" FOREIGN KEY ("organization_id","last_approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balances" ADD CONSTRAINT "opening_balances_entry_fk" FOREIGN KEY ("organization_id","entity_id","entry_id") REFERENCES "public"."journal_entries"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "opening_balance_lines_opening_idx" ON "opening_balance_lines" USING btree ("organization_id","opening_id","position");--> statement-breakpoint
CREATE INDEX "opening_balance_lines_account_idx" ON "opening_balance_lines" USING btree ("organization_id","entity_id","account_id");--> statement-breakpoint
CREATE INDEX "opening_balance_lines_project_idx" ON "opening_balance_lines" USING btree ("organization_id","project_id") WHERE "opening_balance_lines"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "opening_balance_lines_counterparty_idx" ON "opening_balance_lines" USING btree ("organization_id","counterparty_entity_id") WHERE "opening_balance_lines"."counterparty_entity_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "opening_balances_one_open" ON "opening_balances" USING btree ("organization_id","entity_id") WHERE "opening_balances"."status" in ('draft', 'sent');--> statement-breakpoint
CREATE INDEX "opening_balances_round_idx" ON "opening_balances" USING btree ("organization_id","entity_id","round" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "opening_balances_request_idx" ON "opening_balances" USING btree ("organization_id","approval_request_id") WHERE "opening_balances"."approval_request_id" is not null;--> statement-breakpoint
CREATE INDEX "opening_balances_last_request_idx" ON "opening_balances" USING btree ("organization_id","last_approval_request_id") WHERE "opening_balances"."last_approval_request_id" is not null;--> statement-breakpoint
CREATE INDEX "opening_balances_sent_by_idx" ON "opening_balances" USING btree ("sent_by_user_id");--> statement-breakpoint
CREATE INDEX "opening_balances_created_by_idx" ON "opening_balances" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_one_undo" ON "journal_entries" USING btree ("organization_id","source_type","source_id") WHERE "journal_entries"."event" in ('undone', 'undone_covered');--> statement-breakpoint
CREATE UNIQUE INDEX "posting_links_one_undo" ON "posting_links" USING btree ("organization_id","source_type","source_id") WHERE "posting_links"."event" in ('undone', 'undone_covered');--> statement-breakpoint
ALTER TABLE "books_settings" ADD CONSTRAINT "books_settings_version_positive" CHECK ("books_settings"."version" >= 1);--> statement-breakpoint
ALTER TABLE "books_settings" ADD CONSTRAINT "books_settings_catch_up" CHECK (("books_settings"."catch_up_started_at" is null or "books_settings"."started_at" is not null)
        and ("books_settings"."catch_up_total" is null or "books_settings"."catch_up_total" >= 0)
        and "books_settings"."catch_up_done" >= 0
        and ("books_settings"."catch_up_finished_at" is null or "books_settings"."catch_up_started_at" is not null));--> statement-breakpoint
ALTER TABLE "books_settings" ADD CONSTRAINT "books_settings_catch_up_stop" CHECK (("books_settings"."catch_up_stopped_at" is null) = ("books_settings"."catch_up_stop" is null));
