-- Finance slice 13 PR 2 (plan §3 "0130"; decision 0093): resolving Unmatched money in, generated
-- and then reordered by hand: each composite foreign key after the unique key it names.
-- drizzle-kit migrate applies every pending file in one transaction, so nothing here is committed
-- before 0131 runs: the new enum values are only ever compared as text (`event::text in (…)`) in
-- this file and 0131, which Postgres allows in the transaction that adds them; using one as an
-- enum value before commit would fail ("unsafe use of new value"). The receipts foreign key is
-- added NOT VALID and then validated only to match 0125 and 0129: in one transaction that saves
-- no lock time (ADD CONSTRAINT's lock is held to commit). Every receipt passes: the column is new.
-- Owner, 31 Dec 2026: reversing a Paystack receipt for the wrong sale, the wrong amount or another
-- reason puts its money back in the queue as a new row on the same, receipted transaction, so the
-- one-row-per-transaction key becomes one per queued transaction plus one per reversed receipt.
-- Pre-deploy: select count(*), status from unmatched_money group by 2;
--             select count(*) from receipts where paystack_transaction_id is not null;
ALTER TYPE "public"."ledger_event" ADD VALUE 'reversed_to_suspense';
--> statement-breakpoint
ALTER TYPE "public"."ledger_event" ADD VALUE 'reversed_to_gateway';
--> statement-breakpoint
ALTER TYPE "public"."unmatched_reason" ADD VALUE 'receipt_reversed';
--> statement-breakpoint
ALTER TABLE "unmatched_money" DROP CONSTRAINT "unmatched_money_transaction_unique";
--> statement-breakpoint
ALTER TABLE "unmatched_money" DROP CONSTRAINT "unmatched_money_queued";
--> statement-breakpoint
ALTER TABLE "unmatched_money" DROP CONSTRAINT "unmatched_money_open";
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "reversed_receipt_id" uuid;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "resolved_receipt_id" uuid;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "resolved_by_user_id" uuid;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "resolved_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "resolved_digest" text;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "left_note" text;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "left_by_user_id" uuid;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "left_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "closed_note" text;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "closed_by_user_id" uuid;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD COLUMN "closed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "unmatched_money_id" uuid;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_left_by_user_id_users_id_fk" FOREIGN KEY ("left_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_closed_by_user_id_users_id_fk" FOREIGN KEY ("closed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "unmatched_money_queued_transaction_unique" ON "unmatched_money" USING btree ("paystack_transaction_id") WHERE "unmatched_money"."reversed_receipt_id" is null;
--> statement-breakpoint
CREATE INDEX "unmatched_money_resolved_receipt_idx" ON "unmatched_money" USING btree ("organization_id","resolved_receipt_id") WHERE "unmatched_money"."resolved_receipt_id" is not null;
--> statement-breakpoint
CREATE INDEX "receipts_unmatched_money_idx" ON "receipts" USING btree ("organization_id","unmatched_money_id") WHERE "receipts"."unmatched_money_id" is not null;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_reversed_receipt_unique" UNIQUE("organization_id","reversed_receipt_id");
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_org_entity_id_transaction_unique" UNIQUE("organization_id","entity_id","id","paystack_transaction_id");
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_org_entity_id_unmatched_unique" UNIQUE("organization_id","entity_id","id","unmatched_money_id");
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_org_entity_id_transaction_unique" UNIQUE("organization_id","entity_id","id","paystack_transaction_id");
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_resolved_receipt_fk" FOREIGN KEY ("organization_id","entity_id","resolved_receipt_id","id") REFERENCES "public"."receipts"("organization_id","entity_id","id","unmatched_money_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_reversed_receipt_fk" FOREIGN KEY ("organization_id","entity_id","reversed_receipt_id","paystack_transaction_id") REFERENCES "public"."receipts"("organization_id","entity_id","id","paystack_transaction_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_unmatched_money_fk" FOREIGN KEY ("organization_id","entity_id","unmatched_money_id","paystack_transaction_id") REFERENCES "public"."unmatched_money"("organization_id","entity_id","id","paystack_transaction_id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "receipts" VALIDATE CONSTRAINT "receipts_unmatched_money_fk";
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_outcome" CHECK (("unmatched_money"."reversed_receipt_id" is null) = ("unmatched_money"."transaction_outcome" = 'queued'));
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_status" CHECK (case "unmatched_money"."status"
        when 'open' then num_nonnulls("unmatched_money"."resolved_receipt_id", "unmatched_money"."resolved_by_user_id", "unmatched_money"."resolved_at",
          "unmatched_money"."resolved_digest", "unmatched_money"."closed_note", "unmatched_money"."closed_by_user_id", "unmatched_money"."closed_at") = 0
        when 'resolved' then num_nonnulls("unmatched_money"."resolved_receipt_id", "unmatched_money"."resolved_by_user_id", "unmatched_money"."resolved_at",
          "unmatched_money"."resolved_digest") = 4
          and num_nonnulls("unmatched_money"."closed_note", "unmatched_money"."closed_by_user_id", "unmatched_money"."closed_at") = 0
        when 'dismissed' then num_nonnulls("unmatched_money"."closed_note", "unmatched_money"."closed_by_user_id", "unmatched_money"."closed_at") = 3
          and num_nonnulls("unmatched_money"."resolved_receipt_id", "unmatched_money"."resolved_by_user_id", "unmatched_money"."resolved_at",
            "unmatched_money"."resolved_digest") = 0
          and "unmatched_money"."currency" <> 'NGN'
        else false end);
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_left_together" CHECK (num_nonnulls("unmatched_money"."left_note", "unmatched_money"."left_by_user_id", "unmatched_money"."left_at") in (0, 3));
--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_notes_length" CHECK (("unmatched_money"."left_note" is null or char_length("unmatched_money"."left_note") between 5 and 500)
        and ("unmatched_money"."closed_note" is null or char_length("unmatched_money"."closed_note") between 5 and 500));
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_matched_paystack" CHECK ("receipts"."unmatched_money_id" is null or "receipts"."paystack_transaction_id" is not null);
