-- Finance slice 14 PR 2 (plan §3 "0134"; decision 0095): Not buyer money, generated and then
-- reordered by hand: the unique key a clearing journal names its Paystack row by comes before
-- the foreign key that uses it. drizzle-kit migrate applies every pending file in one
-- transaction, so the new enum values (`bank_item`, `cleared`, `journal`) are only ever compared
-- as text in this file and 0135 (unmatched_money_status casts its status), which Postgres allows
-- in the transaction that adds them. The source-event check moves to 0135 (NOT VALID, then
-- VALIDATE, as 0129 and 0131). Two checks are re-created on unmatched_money and one on
-- bank_statement_lines: both tables are small while `finance.bank_import` is `internal`.
-- Pre-deploy: select count(*) from unmatched_money; select count(*) from bank_statement_lines;
CREATE TYPE "public"."bank_item_kind" AS ENUM('bank_charges', 'interest_received', 'wht_deducted');
--> statement-breakpoint
ALTER TYPE "public"."ledger_source" ADD VALUE 'bank_item';
--> statement-breakpoint
ALTER TYPE "public"."unmatched_status" ADD VALUE 'cleared';
--> statement-breakpoint
ALTER TYPE "public"."bank_line_match" ADD VALUE 'bank_item';
--> statement-breakpoint
ALTER TYPE "public"."bank_line_match" ADD VALUE 'journal';
--> statement-breakpoint
ALTER TABLE "unmatched_money" DROP CONSTRAINT "unmatched_money_status";
--> statement-breakpoint
ALTER TABLE "bank_statement_lines" DROP CONSTRAINT "bank_statement_lines_match_fields";
--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD COLUMN "clears_unmatched_money_id" uuid;
--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD COLUMN "clears_statement_line_id" uuid;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "cleared_draft_id" uuid;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "cleared_by_user_id" uuid;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "cleared_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD COLUMN "bank_item_kind" "bank_item_kind";
--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD COLUMN "fx_rate" numeric(18, 6);
--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD COLUMN "fx_rate_source" "fx_rate_source";
--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD COLUMN "fx_rate_date" date;
--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD COLUMN "journal_draft_id" uuid;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_org_entity_id_unique" UNIQUE("organization_id","entity_id","id");
--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_clears_unmatched_fk" FOREIGN KEY ("organization_id","entity_id","clears_unmatched_money_id") REFERENCES "public"."unmatched_money"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_clears_line_fk" FOREIGN KEY ("organization_id","entity_id","clears_statement_line_id") REFERENCES "public"."bank_statement_lines"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_cleared_by_user_id_users_id_fk" FOREIGN KEY ("cleared_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_cleared_draft_fk" FOREIGN KEY ("organization_id","entity_id","cleared_draft_id") REFERENCES "public"."journal_drafts"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_journal_draft_fk" FOREIGN KEY ("organization_id","entity_id","journal_draft_id") REFERENCES "public"."journal_drafts"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "journal_drafts_clears_unmatched_live" ON "journal_drafts" USING btree ("organization_id","clears_unmatched_money_id") WHERE "journal_drafts"."clears_unmatched_money_id" is not null and "journal_drafts"."status" in ('draft', 'sent');
--> statement-breakpoint
CREATE UNIQUE INDEX "journal_drafts_clears_line_live" ON "journal_drafts" USING btree ("organization_id","clears_statement_line_id") WHERE "journal_drafts"."clears_statement_line_id" is not null and "journal_drafts"."status" in ('draft', 'sent');
--> statement-breakpoint
CREATE INDEX "journal_drafts_clears_unmatched_idx" ON "journal_drafts" USING btree ("organization_id","clears_unmatched_money_id") WHERE "journal_drafts"."clears_unmatched_money_id" is not null;
--> statement-breakpoint
CREATE INDEX "journal_drafts_clears_line_idx" ON "journal_drafts" USING btree ("organization_id","clears_statement_line_id") WHERE "journal_drafts"."clears_statement_line_id" is not null;
--> statement-breakpoint
CREATE INDEX "unmatched_money_cleared_draft_idx" ON "unmatched_money" USING btree ("organization_id","cleared_draft_id") WHERE "unmatched_money"."cleared_draft_id" is not null;
--> statement-breakpoint
CREATE INDEX "unmatched_money_cleared_by_idx" ON "unmatched_money" USING btree ("cleared_by_user_id") WHERE "unmatched_money"."cleared_by_user_id" is not null;
--> statement-breakpoint
CREATE INDEX "bank_statement_lines_journal_draft_idx" ON "bank_statement_lines" USING btree ("organization_id","journal_draft_id") WHERE "bank_statement_lines"."journal_draft_id" is not null;
--> statement-breakpoint
ALTER TABLE "journal_drafts" ADD CONSTRAINT "journal_drafts_clears_one" CHECK (num_nonnulls("journal_drafts"."clears_unmatched_money_id", "journal_drafts"."clears_statement_line_id") <= 1);
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_status" CHECK (case "unmatched_money"."status"::text
        when 'open' then num_nonnulls("unmatched_money"."resolved_receipt_id", "unmatched_money"."resolved_by_user_id", "unmatched_money"."resolved_at",
          "unmatched_money"."resolved_digest", "unmatched_money"."closed_note", "unmatched_money"."closed_by_user_id", "unmatched_money"."closed_at",
          "unmatched_money"."cleared_draft_id", "unmatched_money"."cleared_by_user_id", "unmatched_money"."cleared_at") = 0
        when 'resolved' then num_nonnulls("unmatched_money"."resolved_receipt_id", "unmatched_money"."resolved_by_user_id", "unmatched_money"."resolved_at",
          "unmatched_money"."resolved_digest") = 4
          and num_nonnulls("unmatched_money"."closed_note", "unmatched_money"."closed_by_user_id", "unmatched_money"."closed_at",
            "unmatched_money"."cleared_draft_id", "unmatched_money"."cleared_by_user_id", "unmatched_money"."cleared_at") = 0
        when 'dismissed' then num_nonnulls("unmatched_money"."closed_note", "unmatched_money"."closed_by_user_id", "unmatched_money"."closed_at") = 3
          and num_nonnulls("unmatched_money"."resolved_receipt_id", "unmatched_money"."resolved_by_user_id", "unmatched_money"."resolved_at",
            "unmatched_money"."resolved_digest", "unmatched_money"."cleared_draft_id", "unmatched_money"."cleared_by_user_id", "unmatched_money"."cleared_at") = 0
          and "unmatched_money"."currency" <> 'NGN'
        when 'cleared' then num_nonnulls("unmatched_money"."cleared_draft_id", "unmatched_money"."cleared_by_user_id", "unmatched_money"."cleared_at") = 3
          and num_nonnulls("unmatched_money"."resolved_receipt_id", "unmatched_money"."resolved_by_user_id", "unmatched_money"."resolved_at",
            "unmatched_money"."resolved_digest", "unmatched_money"."closed_note", "unmatched_money"."closed_by_user_id", "unmatched_money"."closed_at") = 0
          and "unmatched_money"."currency" = 'NGN'
        else false end);
--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_fx" CHECK (num_nonnulls("bank_statement_lines"."fx_rate", "bank_statement_lines"."fx_rate_source", "bank_statement_lines"."fx_rate_date") in (0, 3)
        and ("bank_statement_lines"."fx_rate" is null or ("bank_statement_lines"."fx_rate" <> 'NaN' and "bank_statement_lines"."fx_rate" > 0))
        and ("bank_statement_lines"."fx_rate" is null or ("bank_statement_lines"."bank_item_kind" is not null and "bank_statement_lines"."currency" <> 'NGN'))
        and ("bank_statement_lines"."bank_item_kind" is null or "bank_statement_lines"."currency" = 'NGN' or "bank_statement_lines"."fx_rate" is not null));
--> statement-breakpoint
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_match_fields" CHECK (("bank_statement_lines"."match" is null) = ("bank_statement_lines"."matched_at" is null)
        and ("bank_statement_lines"."matched_at" is null) = ("bank_statement_lines"."matched_by_user_id" is null)
        and (coalesce("bank_statement_lines"."match"::text, '') in ('receipt_linked', 'receipt_recorded'))
          = ("bank_statement_lines"."receipt_id" is not null)
        and (coalesce("bank_statement_lines"."match"::text, '') = 'settlement_linked')
          = ("bank_statement_lines"."paystack_settlement_id" is not null)
        and ("bank_statement_lines"."direction" = 'credit' or coalesce("bank_statement_lines"."match"::text, '')
          not in ('receipt_linked', 'receipt_recorded', 'settlement_linked'))
        and (coalesce("bank_statement_lines"."match"::text, '') in ('receipt_recorded', 'bank_item', 'journal')
          or "bank_statement_lines"."posted_on" is null)
        and (coalesce("bank_statement_lines"."match"::text, '') = 'bank_item') = ("bank_statement_lines"."bank_item_kind" is not null)
        and (coalesce("bank_statement_lines"."match"::text, '') in ('bank_item', 'journal'))
          <= ("bank_statement_lines"."posted_on" is not null)
        and (coalesce("bank_statement_lines"."match"::text, '') = 'journal') = ("bank_statement_lines"."journal_draft_id" is not null));
