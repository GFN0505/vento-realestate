CREATE TYPE "public"."receipt_kind" AS ENUM('receipt', 'opening');--> statement-breakpoint
CREATE TYPE "public"."receipt_method" AS ENUM('bank_transfer', 'foreign_transfer', 'pos', 'cash', 'cheque', 'card');--> statement-breakpoint
CREATE TYPE "public"."receipt_status" AS ENUM('recorded', 'held', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."reversal_reason" AS ENUM('recorded_twice', 'wrong_subscription', 'wrong_amount', 'recalled_by_bank', 'aml_review', 'other');--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'receipt_pdf';--> statement-breakpoint
-- First: receipt_allocations' row key below references it.
ALTER TABLE "schedule_rows" ADD CONSTRAINT "schedule_rows_org_id_subscription_unique" UNIQUE("organization_id","id","subscription_id");--> statement-breakpoint
CREATE TABLE "collection_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"bank_code" text,
	"bank_name" text NOT NULL,
	"account_name" text NOT NULL,
	"account_number" text NOT NULL,
	"currency" char(3) NOT NULL,
	"show_on_letters" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collection_accounts_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "collection_accounts_org_entity_id_currency_unique" UNIQUE("organization_id","entity_id","id","currency"),
	CONSTRAINT "collection_accounts_nuban" CHECK ("collection_accounts"."bank_code" is null or "collection_accounts"."account_number" ~ '^[0-9]{10}$'),
	CONSTRAINT "collection_accounts_foreign_number" CHECK ("collection_accounts"."bank_code" is not null or "collection_accounts"."account_number" ~ '^[A-Z0-9]{6,34}$'),
	CONSTRAINT "collection_accounts_bank_code" CHECK ("collection_accounts"."bank_code" is null or "collection_accounts"."bank_code" ~ '^[0-9]{3}$'),
	CONSTRAINT "collection_accounts_names" CHECK (char_length("collection_accounts"."bank_name") between 2 and 80 and char_length("collection_accounts"."account_name") between 2 and 80),
	CONSTRAINT "collection_accounts_currency_known" CHECK ("collection_accounts"."currency" in ('NGN', 'USD', 'GBP', 'EUR')),
	CONSTRAINT "collection_accounts_archived_pair" CHECK (("collection_accounts"."archived_at" is null) = ("collection_accounts"."archived_by_user_id" is null)),
	CONSTRAINT "collection_accounts_version_positive" CHECK ("collection_accounts"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "receipt_allocations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"schedule_row_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_allocations_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "receipt_allocations_receipt_row_unique" UNIQUE("receipt_id","schedule_row_id"),
	CONSTRAINT "receipt_allocations_amount_positive" CHECK ("receipt_allocations"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "receipt_reversals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"reason" "reversal_reason" NOT NULL,
	"note" text NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"approval_request_id" uuid NOT NULL,
	"approved_by" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_reversals_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "receipt_reversals_receipt_unique" UNIQUE("receipt_id"),
	CONSTRAINT "receipt_reversals_note_length" CHECK (char_length("receipt_reversals"."note") between 3 and 500)
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"kind" "receipt_kind" DEFAULT 'receipt' NOT NULL,
	"number" integer,
	"received_on" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"fx_rate" numeric(18, 6),
	"fx_rate_source" "fx_rate_source",
	"fx_rate_date" date,
	"amount_ngn" numeric(14, 2) NOT NULL,
	"method" "receipt_method" NOT NULL,
	"collection_account_id" uuid,
	"bank_reference" text,
	"note" text,
	"status" "receipt_status" DEFAULT 'recorded' NOT NULL,
	"held_at" timestamp with time zone,
	"held_rule_id" uuid,
	"cleared_at" timestamp with time zone,
	"cleared_by_user_id" uuid,
	"clear_note" text,
	"no_other_clearer" boolean DEFAULT false NOT NULL,
	"duplicate_of_receipt_id" uuid,
	"recorded_by_user_id" uuid NOT NULL,
	"snapshot" jsonb NOT NULL,
	"pdf_file_id" uuid,
	"reversed_pdf_file_id" uuid,
	"emailed_at" timestamp with time zone,
	"reversed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipts_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "receipts_org_id_subscription_currency_unique" UNIQUE("organization_id","id","subscription_id","currency"),
	CONSTRAINT "receipts_amount_positive" CHECK ("receipts"."amount" > 0),
	CONSTRAINT "receipts_currency_known" CHECK ("receipts"."currency" in ('NGN', 'USD', 'GBP', 'EUR')),
	CONSTRAINT "receipts_ngn_has_no_rate" CHECK (("receipts"."currency" = 'NGN') = ("receipts"."fx_rate" is null)),
	CONSTRAINT "receipts_fx_together" CHECK (num_nonnulls("receipts"."fx_rate", "receipts"."fx_rate_source", "receipts"."fx_rate_date") in (0, 3)),
	CONSTRAINT "receipts_fx_rate_positive" CHECK ("receipts"."fx_rate" is null or "receipts"."fx_rate" > 0),
	CONSTRAINT "receipts_amount_ngn" CHECK ("receipts"."amount_ngn" = case when "receipts"."currency" = 'NGN' then "receipts"."amount" else round("receipts"."amount" * "receipts"."fx_rate", 2) end),
	CONSTRAINT "receipts_kind_fields" CHECK (("receipts"."kind" = 'receipt') = ("receipts"."number" is not null) and ("receipts"."kind" <> 'receipt' or "receipts"."collection_account_id" is not null)),
	CONSTRAINT "receipts_held_is_cash" CHECK ("receipts"."held_at" is null or "receipts"."method" = 'cash'),
	CONSTRAINT "receipts_held_status" CHECK ("receipts"."status" <> 'held' or ("receipts"."held_at" is not null and "receipts"."cleared_at" is null)),
	CONSTRAINT "receipts_held_rule_only_held" CHECK ("receipts"."held_rule_id" is null or "receipts"."held_at" is not null),
	CONSTRAINT "receipts_cleared_together" CHECK (num_nonnulls("receipts"."cleared_at", "receipts"."cleared_by_user_id", "receipts"."clear_note") in (0, 3)
        and ("receipts"."cleared_at" is null or "receipts"."held_at" is not null)
        and ("receipts"."cleared_at" is not null or not "receipts"."no_other_clearer")),
	CONSTRAINT "receipts_reversed_at" CHECK (("receipts"."status" = 'reversed') = ("receipts"."reversed_at" is not null)),
	CONSTRAINT "receipts_reversed_pdf_only_reversed" CHECK ("receipts"."reversed_pdf_file_id" is null or "receipts"."status" = 'reversed'),
	CONSTRAINT "receipts_bank_reference_length" CHECK ("receipts"."bank_reference" is null or char_length("receipts"."bank_reference") between 1 and 80),
	CONSTRAINT "receipts_note_length" CHECK ("receipts"."note" is null or char_length("receipts"."note") between 1 and 300),
	CONSTRAINT "receipts_clear_note_length" CHECK ("receipts"."clear_note" is null or char_length("receipts"."clear_note") between 3 and 500)
);
--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD CONSTRAINT "collection_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD CONSTRAINT "collection_accounts_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD CONSTRAINT "collection_accounts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD CONSTRAINT "collection_accounts_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_receipt_fk" FOREIGN KEY ("organization_id","receipt_id","subscription_id","currency") REFERENCES "public"."receipts"("organization_id","id","subscription_id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_row_fk" FOREIGN KEY ("organization_id","schedule_row_id","subscription_id") REFERENCES "public"."schedule_rows"("organization_id","id","subscription_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_reversals" ADD CONSTRAINT "receipt_reversals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_reversals" ADD CONSTRAINT "receipt_reversals_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_reversals" ADD CONSTRAINT "receipt_reversals_receipt_fk" FOREIGN KEY ("organization_id","receipt_id") REFERENCES "public"."receipts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_reversals" ADD CONSTRAINT "receipt_reversals_approval_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_held_rule_id_statutory_rules_id_fk" FOREIGN KEY ("held_rule_id") REFERENCES "public"."statutory_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_cleared_by_user_id_users_id_fk" FOREIGN KEY ("cleared_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_subscription_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_subscription_currency_fk" FOREIGN KEY ("organization_id","subscription_id","currency") REFERENCES "public"."subscriptions"("organization_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_buyer_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."buyer_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_collection_account_fk" FOREIGN KEY ("organization_id","entity_id","collection_account_id","currency") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_pdf_file_fk" FOREIGN KEY ("organization_id","pdf_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_reversed_pdf_file_fk" FOREIGN KEY ("organization_id","reversed_pdf_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_duplicate_of_fk" FOREIGN KEY ("organization_id","duplicate_of_receipt_id") REFERENCES "public"."receipts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "collection_accounts_live_number_unique" ON "collection_accounts" USING btree ("organization_id","entity_id",lower("bank_name"),"account_number") WHERE "collection_accounts"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "collection_accounts_shown_idx" ON "collection_accounts" USING btree ("organization_id","entity_id","currency") WHERE "collection_accounts"."archived_at" is null and "collection_accounts"."show_on_letters";--> statement-breakpoint
CREATE INDEX "collection_accounts_archived_by_idx" ON "collection_accounts" USING btree ("archived_by_user_id");--> statement-breakpoint
CREATE INDEX "collection_accounts_created_by_idx" ON "collection_accounts" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "receipt_allocations_org_row_idx" ON "receipt_allocations" USING btree ("organization_id","schedule_row_id");--> statement-breakpoint
CREATE INDEX "receipt_allocations_org_receipt_idx" ON "receipt_allocations" USING btree ("organization_id","receipt_id");--> statement-breakpoint
CREATE INDEX "receipt_reversals_org_receipt_idx" ON "receipt_reversals" USING btree ("organization_id","receipt_id");--> statement-breakpoint
CREATE INDEX "receipt_reversals_approval_request_idx" ON "receipt_reversals" USING btree ("organization_id","approval_request_id");--> statement-breakpoint
CREATE INDEX "receipt_reversals_requested_by_idx" ON "receipt_reversals" USING btree ("requested_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receipts_org_number_unique" ON "receipts" USING btree ("organization_id","number") WHERE "receipts"."number" is not null;--> statement-breakpoint
CREATE INDEX "receipts_org_subscription_idx" ON "receipts" USING btree ("organization_id","subscription_id","received_on");--> statement-breakpoint
CREATE INDEX "receipts_org_entity_received_idx" ON "receipts" USING btree ("organization_id","entity_id","received_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "receipts_held_idx" ON "receipts" USING btree ("organization_id","status") WHERE "receipts"."status" = 'held';--> statement-breakpoint
CREATE INDEX "receipts_duplicate_check_idx" ON "receipts" USING btree ("organization_id","entity_id",lower(regexp_replace("bank_reference", '\s', '', 'g')),"amount","received_on");--> statement-breakpoint
CREATE INDEX "receipts_account_idx" ON "receipts" USING btree ("organization_id","collection_account_id");--> statement-breakpoint
CREATE INDEX "receipts_contact_idx" ON "receipts" USING btree ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX "receipts_recorded_by_idx" ON "receipts" USING btree ("recorded_by_user_id");--> statement-breakpoint
CREATE INDEX "receipts_cleared_by_idx" ON "receipts" USING btree ("cleared_by_user_id");--> statement-breakpoint
CREATE INDEX "receipts_held_rule_idx" ON "receipts" USING btree ("held_rule_id");--> statement-breakpoint
CREATE INDEX "receipts_duplicate_of_idx" ON "receipts" USING btree ("duplicate_of_receipt_id");
