-- Finance slice 10 PR 4 (plan §3 `0116`, decision 0086): a WHT remittance's reversal, written by
-- the last approval of its request. One per remittance; the remittance, its items and credit
-- notes stay as recorded. Its guards are in 0117. A new, empty table.
--
-- And two covering indexes for Taxes' per-line sums (the 12-open-months tile): bill_payment_wht
-- by (org, payment) with the amount and authority, and 0115's partial bill_payments index with
-- `id` added, so the detail joins payments to their WHT lines from the indexes alone. Each is
-- built before the index it replaces is dropped, so the reads always have one. Not
-- CONCURRENTLY: R1's tables are small. Pre-deploy: `select count(*)` from bill_payment_wht and
-- bill_payments; above about a million rows, build them CONCURRENTLY in a migration of their own
-- first.
CREATE INDEX "bill_payment_wht_payment_cover_idx" ON "bill_payment_wht" USING btree ("organization_id","payment_id","amount","authority","authority_state");--> statement-breakpoint
DROP INDEX "bill_payment_wht_payment_idx";--> statement-breakpoint
CREATE INDEX "bill_payments_wht_open_cover_idx" ON "bill_payments" USING btree ("organization_id","entity_id","paid_on","wht_amount","id") WHERE "bill_payments"."wht_amount" > 0;--> statement-breakpoint
DROP INDEX "bill_payments_wht_open_idx";--> statement-breakpoint
CREATE TABLE "wht_remittance_reversals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"remittance_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"reversed_on" date NOT NULL,
	"approval_request_id" uuid NOT NULL,
	"asked_by_user_id" uuid NOT NULL,
	"reversed_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wht_remittance_reversals_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "wht_remittance_reversals_remittance_unique" UNIQUE("remittance_id"),
	CONSTRAINT "wht_remittance_reversals_reason" CHECK (char_length("wht_remittance_reversals"."reason") between 3 and 300)
);
--> statement-breakpoint
ALTER TABLE "wht_remittance_reversals" ADD CONSTRAINT "wht_remittance_reversals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittance_reversals" ADD CONSTRAINT "wht_remittance_reversals_asked_by_user_id_users_id_fk" FOREIGN KEY ("asked_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittance_reversals" ADD CONSTRAINT "wht_remittance_reversals_reversed_by_user_id_users_id_fk" FOREIGN KEY ("reversed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittance_reversals" ADD CONSTRAINT "wht_remittance_reversals_remittance_fk" FOREIGN KEY ("organization_id","entity_id","remittance_id") REFERENCES "public"."wht_remittances"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittance_reversals" ADD CONSTRAINT "wht_remittance_reversals_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wht_remittance_reversals_entity_day_idx" ON "wht_remittance_reversals" USING btree ("organization_id","entity_id","reversed_on");--> statement-breakpoint
CREATE INDEX "wht_remittance_reversals_request_idx" ON "wht_remittance_reversals" USING btree ("organization_id","approval_request_id");--> statement-breakpoint
CREATE INDEX "wht_remittance_reversals_asked_by_idx" ON "wht_remittance_reversals" USING btree ("asked_by_user_id");--> statement-breakpoint
CREATE INDEX "wht_remittance_reversals_reversed_by_idx" ON "wht_remittance_reversals" USING btree ("reversed_by_user_id");--> statement-breakpoint
-- A credit note's "being sent" marker: set right before the mailer is called, cleared by the mark
-- after it, so a reversal tells exactly the vendors who got or are getting a note (decision 0086).
ALTER TABLE "wht_credit_notes" ADD COLUMN "email_sending_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "wht_credit_notes" ADD CONSTRAINT "wht_credit_notes_sending" CHECK ("wht_credit_notes"."email_sending_at" is null or "wht_credit_notes"."email_status" = 'queued');
