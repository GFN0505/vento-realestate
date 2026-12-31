CREATE TYPE "public"."bank_line_direction" AS ENUM('credit', 'debit');--> statement-breakpoint
CREATE TYPE "public"."bank_line_match" AS ENUM('receipt_linked', 'settlement_linked', 'receipt_recorded');--> statement-breakpoint
CREATE TYPE "public"."bank_line_proposal" AS ENUM('already_recorded', 'settlement', 'exact', 'check', 'none', 'before_start');--> statement-breakpoint
ALTER TYPE "public"."import_kind" ADD VALUE 'bank_statement';--> statement-breakpoint
CREATE TABLE "bank_statement_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"collection_account_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"statement_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"line_on" date NOT NULL,
	"narration" text NOT NULL,
	"reference" text,
	"direction" "bank_line_direction" NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"balance" numeric(14, 2),
	"line_key" char(64) NOT NULL,
	"occurrence" smallint NOT NULL,
	"proposal" "bank_line_proposal" DEFAULT 'none' NOT NULL,
	"proposed_receipt_id" uuid,
	"proposed_settlement_id" uuid,
	"proposed_subscription_id" uuid,
	"candidate_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"proposal_note" text,
	"proposed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"match" "bank_line_match",
	"receipt_id" uuid,
	"paystack_settlement_id" uuid,
	"posted_on" date,
	"matched_by_user_id" uuid,
	"matched_at" timestamp with time zone,
	"matched_digest" text,
	"reopened_at" timestamp with time zone,
	"left_note" text,
	"left_by_user_id" uuid,
	"left_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_statement_lines_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "bank_statement_lines_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "bank_statement_lines_key_unique" UNIQUE("organization_id","collection_account_id","line_key","occurrence"),
	CONSTRAINT "bank_statement_lines_row_unique" UNIQUE("organization_id","statement_id","row_number"),
	CONSTRAINT "bank_statement_lines_amount" CHECK ("bank_statement_lines"."amount" > 0),
	CONSTRAINT "bank_statement_lines_occurrence" CHECK ("bank_statement_lines"."occurrence" >= 1),
	CONSTRAINT "bank_statement_lines_row_number" CHECK ("bank_statement_lines"."row_number" >= 1),
	CONSTRAINT "bank_statement_lines_key" CHECK ("bank_statement_lines"."line_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "bank_statement_lines_texts" CHECK (char_length("bank_statement_lines"."narration") between 1 and 500
        and ("bank_statement_lines"."reference" is null or char_length("bank_statement_lines"."reference") between 1 and 100)
        and ("bank_statement_lines"."proposal_note" is null or char_length("bank_statement_lines"."proposal_note") <= 200)
        and ("bank_statement_lines"."left_note" is null or char_length("bank_statement_lines"."left_note") between 5 and 500)),
	CONSTRAINT "bank_statement_lines_candidates" CHECK (cardinality("bank_statement_lines"."candidate_ids") <= 5),
	CONSTRAINT "bank_statement_lines_match_fields" CHECK (("bank_statement_lines"."match" is null) = ("bank_statement_lines"."matched_at" is null)
        and ("bank_statement_lines"."matched_at" is null) = ("bank_statement_lines"."matched_by_user_id" is null)
        and (coalesce("bank_statement_lines"."match"::text, '') in ('receipt_linked', 'receipt_recorded'))
          = ("bank_statement_lines"."receipt_id" is not null)
        and (coalesce("bank_statement_lines"."match"::text, '') = 'settlement_linked')
          = ("bank_statement_lines"."paystack_settlement_id" is not null)
        and ("bank_statement_lines"."direction" = 'credit' or coalesce("bank_statement_lines"."match"::text, '')
          not in ('receipt_linked', 'receipt_recorded', 'settlement_linked'))
        and (coalesce("bank_statement_lines"."match"::text, '') = 'receipt_recorded' or "bank_statement_lines"."posted_on" is null)),
	CONSTRAINT "bank_statement_lines_left_fields" CHECK (num_nonnulls("bank_statement_lines"."left_note", "bank_statement_lines"."left_by_user_id", "bank_statement_lines"."left_at") in (0, 3))
);
--> statement-breakpoint
CREATE TABLE "bank_statements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"collection_account_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"import_job_id" uuid NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"lines" integer NOT NULL,
	"left_out" integer NOT NULL,
	"credits" numeric(14, 2) NOT NULL,
	"debits" numeric(14, 2) NOT NULL,
	"opening_balance" numeric(14, 2),
	"closing_balance" numeric(14, 2) NOT NULL,
	"imported_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_statements_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "bank_statements_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "bank_statements_org_entity_id_account_unique" UNIQUE("organization_id","entity_id","id","collection_account_id","currency"),
	CONSTRAINT "bank_statements_org_job_unique" UNIQUE("organization_id","import_job_id"),
	CONSTRAINT "bank_statements_period" CHECK ("bank_statements"."period_from" <= "bank_statements"."period_to"),
	CONSTRAINT "bank_statements_lines" CHECK ("bank_statements"."lines" >= 1 and "bank_statements"."left_out" >= 0),
	CONSTRAINT "bank_statements_totals" CHECK ("bank_statements"."credits" >= 0 and "bank_statements"."debits" >= 0)
);
--> statement-breakpoint
ALTER TABLE "import_jobs" ADD COLUMN "entity_id" uuid;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD COLUMN "collection_account_id" uuid;--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD COLUMN "statement_mapping" jsonb;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_matched_by_user_id_users_id_fk" FOREIGN KEY ("matched_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_left_by_user_id_users_id_fk" FOREIGN KEY ("left_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_statement_fk" FOREIGN KEY ("organization_id","entity_id","statement_id","collection_account_id","currency") REFERENCES "public"."bank_statements"("organization_id","entity_id","id","collection_account_id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_account_fk" FOREIGN KEY ("organization_id","entity_id","collection_account_id","currency") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_receipt_fk" FOREIGN KEY ("organization_id","receipt_id") REFERENCES "public"."receipts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_proposed_receipt_fk" FOREIGN KEY ("organization_id","proposed_receipt_id") REFERENCES "public"."receipts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_settlement_fk" FOREIGN KEY ("organization_id","entity_id","paystack_settlement_id") REFERENCES "public"."paystack_settlements"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_proposed_settlement_fk" FOREIGN KEY ("organization_id","entity_id","proposed_settlement_id") REFERENCES "public"."paystack_settlements"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_proposed_subscription_fk" FOREIGN KEY ("organization_id","proposed_subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_imported_by_user_id_users_id_fk" FOREIGN KEY ("imported_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_job_fk" FOREIGN KEY ("organization_id","import_job_id") REFERENCES "public"."import_jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_account_fk" FOREIGN KEY ("organization_id","entity_id","collection_account_id","currency") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_statement_lines_receipt_unique" ON "bank_statement_lines" USING btree ("organization_id","receipt_id") WHERE "bank_statement_lines"."match" in ('receipt_linked', 'receipt_recorded');--> statement-breakpoint
CREATE UNIQUE INDEX "bank_statement_lines_settlement_unique" ON "bank_statement_lines" USING btree ("organization_id","paystack_settlement_id") WHERE "bank_statement_lines"."paystack_settlement_id" is not null;--> statement-breakpoint
CREATE INDEX "bank_statement_lines_tab_idx" ON "bank_statement_lines" USING btree ("organization_id","statement_id","proposal","line_on");--> statement-breakpoint
CREATE INDEX "bank_statement_lines_queue_idx" ON "bank_statement_lines" USING btree ("organization_id","entity_id","line_on") WHERE "bank_statement_lines"."direction" = 'credit' and "bank_statement_lines"."match" is null and "bank_statement_lines"."proposal" <> 'before_start';--> statement-breakpoint
CREATE INDEX "bank_statement_lines_account_day_idx" ON "bank_statement_lines" USING btree ("organization_id","collection_account_id","line_on");--> statement-breakpoint
CREATE INDEX "bank_statement_lines_proposed_receipt_idx" ON "bank_statement_lines" USING btree ("organization_id","proposed_receipt_id") WHERE "bank_statement_lines"."proposed_receipt_id" is not null;--> statement-breakpoint
CREATE INDEX "bank_statement_lines_proposed_settlement_idx" ON "bank_statement_lines" USING btree ("organization_id","proposed_settlement_id") WHERE "bank_statement_lines"."proposed_settlement_id" is not null;--> statement-breakpoint
CREATE INDEX "bank_statement_lines_proposed_subscription_idx" ON "bank_statement_lines" USING btree ("organization_id","proposed_subscription_id") WHERE "bank_statement_lines"."proposed_subscription_id" is not null;--> statement-breakpoint
CREATE INDEX "bank_statement_lines_matched_by_idx" ON "bank_statement_lines" USING btree ("matched_by_user_id") WHERE "bank_statement_lines"."matched_by_user_id" is not null;--> statement-breakpoint
CREATE INDEX "bank_statement_lines_left_by_idx" ON "bank_statement_lines" USING btree ("left_by_user_id") WHERE "bank_statement_lines"."left_by_user_id" is not null;--> statement-breakpoint
CREATE INDEX "bank_statements_account_idx" ON "bank_statements" USING btree ("organization_id","collection_account_id","period_to" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "bank_statements_entity_idx" ON "bank_statements" USING btree ("organization_id","entity_id","period_to");--> statement-breakpoint
CREATE INDEX "bank_statements_imported_by_idx" ON "bank_statements" USING btree ("imported_by_user_id");--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_collection_account_fk" FOREIGN KEY ("organization_id","collection_account_id") REFERENCES "public"."collection_accounts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_jobs_account_created_idx" ON "import_jobs" USING btree ("organization_id","collection_account_id","created_at" DESC NULLS LAST) WHERE "import_jobs"."collection_account_id" is not null;--> statement-breakpoint
CREATE INDEX "import_jobs_entity_idx" ON "import_jobs" USING btree ("organization_id","entity_id") WHERE "import_jobs"."entity_id" is not null;--> statement-breakpoint
CREATE INDEX "receipts_account_day_idx" ON "receipts" USING btree ("organization_id","collection_account_id","received_on");--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_account_needed" CHECK (("import_jobs"."kind"::text = 'bank_statement') = ("import_jobs"."collection_account_id" is not null)
        and ("import_jobs"."collection_account_id" is null) = ("import_jobs"."entity_id" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "import_jobs" VALIDATE CONSTRAINT "import_jobs_account_needed";