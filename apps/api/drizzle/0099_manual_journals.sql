CREATE TYPE "public"."journal_draft_status" AS ENUM('draft', 'sent', 'posted', 'discarded');--> statement-breakpoint
CREATE TABLE "journal_draft_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"draft_id" uuid NOT NULL,
	"position" smallint NOT NULL,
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
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_draft_lines_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "journal_draft_lines_position_unique" UNIQUE("draft_id","position"),
	CONSTRAINT "journal_draft_lines_position" CHECK ("journal_draft_lines"."position" between 1 and 100),
	CONSTRAINT "journal_draft_lines_one_side" CHECK ("journal_draft_lines"."debit" <> 'NaN' and "journal_draft_lines"."credit" <> 'NaN' and "journal_draft_lines"."currency_amount" <> 'NaN'
        and (("journal_draft_lines"."debit" > 0 and "journal_draft_lines"."credit" = 0) or ("journal_draft_lines"."credit" > 0 and "journal_draft_lines"."debit" = 0))),
	CONSTRAINT "journal_draft_lines_currency" CHECK ("journal_draft_lines"."currency" in ('NGN', 'USD', 'GBP', 'EUR')),
	CONSTRAINT "journal_draft_lines_fx_together" CHECK (("journal_draft_lines"."fx_rate" is null) = ("journal_draft_lines"."fx_rate_source" is null)
        and ("journal_draft_lines"."fx_rate" is null) = ("journal_draft_lines"."fx_rate_date" is null)
        and ("journal_draft_lines"."fx_rate" is null or ("journal_draft_lines"."fx_rate" <> 'NaN' and "journal_draft_lines"."fx_rate" > 0))),
	CONSTRAINT "journal_draft_lines_amounts" CHECK (case when "journal_draft_lines"."currency" = 'NGN'
          then "journal_draft_lines"."fx_rate" is null and "journal_draft_lines"."currency_amount" = "journal_draft_lines"."debit" - "journal_draft_lines"."credit"
          else "journal_draft_lines"."fx_rate" is not null and sign("journal_draft_lines"."currency_amount") = sign("journal_draft_lines"."debit" - "journal_draft_lines"."credit")
            and "journal_draft_lines"."debit" + "journal_draft_lines"."credit" = round(abs("journal_draft_lines"."currency_amount") * "journal_draft_lines"."fx_rate", 2)
        end),
	CONSTRAINT "journal_draft_lines_counterparty_other" CHECK ("journal_draft_lines"."counterparty_entity_id" is distinct from "journal_draft_lines"."entity_id"),
	CONSTRAINT "journal_draft_lines_memo" CHECK ("journal_draft_lines"."memo" is null or char_length("journal_draft_lines"."memo") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "journal_drafts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"client_key" uuid NOT NULL,
	"status" "journal_draft_status" DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"entry_on" date NOT NULL,
	"description" text NOT NULL,
	"reason" text,
	"total_debits" numeric(14, 2) DEFAULT '0' NOT NULL,
	"line_count" smallint DEFAULT 0 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid,
	"editor_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by_user_id" uuid,
	"approval_request_id" uuid,
	"last_approval_request_id" uuid,
	"entry_id" uuid,
	"posted_at" timestamp with time zone,
	"discarded_at" timestamp with time zone,
	"discarded_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_drafts_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "journal_drafts_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "journal_drafts_client_key_unique" UNIQUE("organization_id","client_key"),
	CONSTRAINT "journal_drafts_description" CHECK (char_length("journal_drafts"."description") between 1 and 200),
	CONSTRAINT "journal_drafts_reason" CHECK ("journal_drafts"."reason" is null or char_length("journal_drafts"."reason") between 3 and 500),
	CONSTRAINT "journal_drafts_line_count" CHECK ("journal_drafts"."line_count" between 0 and 100),
	CONSTRAINT "journal_drafts_total" CHECK ("journal_drafts"."total_debits" <> 'NaN' and "journal_drafts"."total_debits" >= 0),
	CONSTRAINT "journal_drafts_version_positive" CHECK ("journal_drafts"."version" >= 1),
	CONSTRAINT "journal_drafts_status" CHECK (case "journal_drafts"."status"
        when 'draft' then "journal_drafts"."sent_at" is null and "journal_drafts"."sent_by_user_id" is null
          and "journal_drafts"."approval_request_id" is null and "journal_drafts"."entry_id" is null and "journal_drafts"."posted_at" is null
          and "journal_drafts"."discarded_at" is null and "journal_drafts"."discarded_by_user_id" is null
        when 'sent' then "journal_drafts"."sent_at" is not null and "journal_drafts"."sent_by_user_id" is not null
          and "journal_drafts"."entry_id" is null and "journal_drafts"."posted_at" is null
          and "journal_drafts"."discarded_at" is null and "journal_drafts"."discarded_by_user_id" is null
        when 'posted' then "journal_drafts"."entry_id" is not null and "journal_drafts"."posted_at" is not null
          and "journal_drafts"."sent_at" is not null and "journal_drafts"."sent_by_user_id" is not null
          and "journal_drafts"."discarded_at" is null and "journal_drafts"."discarded_by_user_id" is null
        else "journal_drafts"."discarded_at" is not null and "journal_drafts"."discarded_by_user_id" is not null
          and "journal_drafts"."sent_at" is null and "journal_drafts"."sent_by_user_id" is null and "journal_drafts"."approval_request_id" is null
          and "journal_drafts"."entry_id" is null and "journal_drafts"."posted_at" is null
      end)
);
--> statement-breakpoint
ALTER TABLE "journal_draft_lines" ADD CONSTRAINT "journal_draft_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_draft_lines" ADD CONSTRAINT "journal_draft_lines_draft_fk" FOREIGN KEY ("organization_id","entity_id","draft_id") REFERENCES "public"."journal_drafts"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_draft_lines" ADD CONSTRAINT "journal_draft_lines_account_fk" FOREIGN KEY ("organization_id","entity_id","account_id") REFERENCES "public"."ledger_account_companies"("organization_id","entity_id","account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_draft_lines" ADD CONSTRAINT "journal_draft_lines_project_fk" FOREIGN KEY ("organization_id","project_id","entity_id") REFERENCES "public"."projects"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_draft_lines" ADD CONSTRAINT "journal_draft_lines_counterparty_fk" FOREIGN KEY ("organization_id","counterparty_entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_sent_by_user_id_users_id_fk" FOREIGN KEY ("sent_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_discarded_by_user_id_users_id_fk" FOREIGN KEY ("discarded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_last_request_fk" FOREIGN KEY ("organization_id","last_approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_entry_fk" FOREIGN KEY ("organization_id","entity_id","entry_id") REFERENCES "public"."journal_entries"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_draft_lines_draft_idx" ON "journal_draft_lines" USING btree ("organization_id","draft_id","position");--> statement-breakpoint
CREATE INDEX "journal_draft_lines_account_idx" ON "journal_draft_lines" USING btree ("organization_id","entity_id","account_id");--> statement-breakpoint
CREATE INDEX "journal_draft_lines_project_idx" ON "journal_draft_lines" USING btree ("organization_id","project_id") WHERE "journal_draft_lines"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "journal_draft_lines_counterparty_idx" ON "journal_draft_lines" USING btree ("organization_id","counterparty_entity_id") WHERE "journal_draft_lines"."counterparty_entity_id" is not null;--> statement-breakpoint
CREATE INDEX "journal_drafts_list_idx" ON "journal_drafts" USING btree ("organization_id","entity_id","status","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "journal_drafts_request_idx" ON "journal_drafts" USING btree ("organization_id","approval_request_id") WHERE "journal_drafts"."approval_request_id" is not null;--> statement-breakpoint
CREATE INDEX "journal_drafts_last_request_idx" ON "journal_drafts" USING btree ("organization_id","last_approval_request_id") WHERE "journal_drafts"."last_approval_request_id" is not null;--> statement-breakpoint
CREATE INDEX "journal_drafts_created_by_idx" ON "journal_drafts" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "journal_drafts_updated_by_idx" ON "journal_drafts" USING btree ("updated_by_user_id");--> statement-breakpoint
CREATE INDEX "journal_drafts_sent_by_idx" ON "journal_drafts" USING btree ("sent_by_user_id");--> statement-breakpoint
CREATE INDEX "journal_drafts_discarded_by_idx" ON "journal_drafts" USING btree ("discarded_by_user_id");--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_manual_approved" CHECK ("journal_entries"."source_type" <> 'manual_journal' or "journal_entries"."approval_request_id" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_manual_approved";