-- Finance slice 10 PR 1 (plan §3 `0114`; decisions 0085 and 0086): WHT remittances, the payments
-- each covers (frozen at record time), and the credit notes issued with them, per company; the
-- partial index the Taxes reads use on bill payments with WHT. The guards, the rewritten
-- source-event check, the statutory day-of-month check and the two due-day rules are in 0115.
--
-- As 0110: the migrator runs every pending migration in one transaction, and Postgres refuses to
-- use an enum value added in a transaction that hasn't committed. 0115 inserts statutory rows with
-- the unit `day_of_month`, so that value must be committed first; the ledger source and the file
-- purpose are added and committed with it, so a later statement that casts them is safe too. IF NOT
-- EXISTS makes a rerun after a later failure safe. Then a new transaction opens for the rest of the
-- run. One new enum, three new empty tables, and one partial index on bill_payments, which holds
-- internal organizations' payments only (`finance.vendor_bills` is internal). Pre-deploy:
-- `select count(*) from bill_payments`; past ~100,000 rows, move the index to its own migration
-- with CONCURRENTLY.
ALTER TYPE "public"."ledger_source" ADD VALUE IF NOT EXISTS 'wht_remittance';
--> statement-breakpoint
ALTER TYPE "public"."statutory_unit" ADD VALUE IF NOT EXISTS 'day_of_month';
--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE IF NOT EXISTS 'wht_credit_note_pdf';
--> statement-breakpoint
COMMIT;
--> statement-breakpoint
BEGIN;
--> statement-breakpoint
CREATE TYPE "public"."wht_credit_note_email" AS ENUM('not_sent', 'queued', 'sent', 'no_email', 'failed');--> statement-breakpoint
CREATE TABLE "wht_credit_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"remittance_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"snapshot" jsonb NOT NULL,
	"pdf_file_id" uuid,
	"cancelled_pdf_file_id" uuid,
	"email_status" "wht_credit_note_email" DEFAULT 'not_sent' NOT NULL,
	"email_attempts" smallint DEFAULT 0 NOT NULL,
	"email_next_at" timestamp with time zone,
	"emailed_at" timestamp with time zone,
	"email_requested_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wht_credit_notes_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "wht_credit_notes_number_unique" UNIQUE("organization_id","entity_id","number"),
	CONSTRAINT "wht_credit_notes_item_unique" UNIQUE("organization_id","remittance_id","payment_id"),
	CONSTRAINT "wht_credit_notes_number" CHECK ("wht_credit_notes"."number" > 0),
	CONSTRAINT "wht_credit_notes_attempts" CHECK ("wht_credit_notes"."email_attempts" between 0 and 5),
	CONSTRAINT "wht_credit_notes_emailed" CHECK (("wht_credit_notes"."email_status" = 'sent') = ("wht_credit_notes"."emailed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "wht_remittance_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"remittance_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wht_remittance_items_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "wht_remittance_items_payment_unique" UNIQUE("organization_id","remittance_id","payment_id"),
	CONSTRAINT "wht_remittance_items_amount" CHECK ("wht_remittance_items"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "wht_remittances" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"authority" "wht_authority" NOT NULL,
	"authority_state" text,
	"period_month" date NOT NULL,
	"paid_on" date NOT NULL,
	"collection_account_id" uuid NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"payment_count" integer NOT NULL,
	"reference" text NOT NULL,
	"note" text,
	"request_key" uuid NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wht_remittances_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "wht_remittances_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "wht_remittances_request_key_unique" UNIQUE("organization_id","request_key"),
	CONSTRAINT "wht_remittances_currency_ngn" CHECK ("wht_remittances"."currency" = 'NGN'),
	CONSTRAINT "wht_remittances_amounts" CHECK ("wht_remittances"."amount" > 0 and "wht_remittances"."payment_count" > 0),
	CONSTRAINT "wht_remittances_period" CHECK ("wht_remittances"."period_month" = date_trunc('month', "wht_remittances"."period_month")::date
        and "wht_remittances"."paid_on" >= "wht_remittances"."period_month"),
	CONSTRAINT "wht_remittances_state" CHECK (("wht_remittances"."authority" = 'state') = ("wht_remittances"."authority_state" is not null)
        and ("wht_remittances"."authority_state" is null or "wht_remittances"."authority_state" in ('Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara'))),
	CONSTRAINT "wht_remittances_text_lengths" CHECK (char_length("wht_remittances"."reference") between 1 and 60
        and ("wht_remittances"."note" is null or char_length("wht_remittances"."note") <= 300))
);
--> statement-breakpoint
ALTER TABLE "wht_credit_notes" ADD CONSTRAINT "wht_credit_notes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_credit_notes" ADD CONSTRAINT "wht_credit_notes_email_requested_by_user_id_users_id_fk" FOREIGN KEY ("email_requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_credit_notes" ADD CONSTRAINT "wht_credit_notes_item_fk" FOREIGN KEY ("organization_id","remittance_id","payment_id") REFERENCES "public"."wht_remittance_items"("organization_id","remittance_id","payment_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_credit_notes" ADD CONSTRAINT "wht_credit_notes_remittance_fk" FOREIGN KEY ("organization_id","entity_id","remittance_id") REFERENCES "public"."wht_remittances"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_credit_notes" ADD CONSTRAINT "wht_credit_notes_vendor_fk" FOREIGN KEY ("organization_id","vendor_id") REFERENCES "public"."vendor_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_credit_notes" ADD CONSTRAINT "wht_credit_notes_pdf_fk" FOREIGN KEY ("organization_id","pdf_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_credit_notes" ADD CONSTRAINT "wht_credit_notes_cancelled_pdf_fk" FOREIGN KEY ("organization_id","cancelled_pdf_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittance_items" ADD CONSTRAINT "wht_remittance_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittance_items" ADD CONSTRAINT "wht_remittance_items_remittance_fk" FOREIGN KEY ("organization_id","entity_id","remittance_id") REFERENCES "public"."wht_remittances"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittance_items" ADD CONSTRAINT "wht_remittance_items_payment_fk" FOREIGN KEY ("organization_id","entity_id","payment_id") REFERENCES "public"."bill_payments"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittance_items" ADD CONSTRAINT "wht_remittance_items_vendor_fk" FOREIGN KEY ("organization_id","vendor_id") REFERENCES "public"."vendor_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittances" ADD CONSTRAINT "wht_remittances_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittances" ADD CONSTRAINT "wht_remittances_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittances" ADD CONSTRAINT "wht_remittances_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wht_remittances" ADD CONSTRAINT "wht_remittances_account_fk" FOREIGN KEY ("organization_id","entity_id","collection_account_id","currency") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wht_credit_notes_remittance_idx" ON "wht_credit_notes" USING btree ("organization_id","remittance_id","number");--> statement-breakpoint
CREATE INDEX "wht_credit_notes_payment_idx" ON "wht_credit_notes" USING btree ("organization_id","payment_id");--> statement-breakpoint
CREATE INDEX "wht_credit_notes_vendor_idx" ON "wht_credit_notes" USING btree ("organization_id","vendor_id");--> statement-breakpoint
CREATE INDEX "wht_credit_notes_pdf_idx" ON "wht_credit_notes" USING btree ("pdf_file_id");--> statement-breakpoint
CREATE INDEX "wht_credit_notes_cancelled_pdf_idx" ON "wht_credit_notes" USING btree ("cancelled_pdf_file_id");--> statement-breakpoint
CREATE INDEX "wht_credit_notes_requested_by_idx" ON "wht_credit_notes" USING btree ("email_requested_by_user_id");--> statement-breakpoint
CREATE INDEX "wht_credit_notes_email_due_idx" ON "wht_credit_notes" USING btree ("email_next_at") WHERE "wht_credit_notes"."email_status" in ('queued', 'failed');--> statement-breakpoint
CREATE INDEX "wht_remittance_items_payment_idx" ON "wht_remittance_items" USING btree ("organization_id","payment_id");--> statement-breakpoint
CREATE INDEX "wht_remittance_items_vendor_idx" ON "wht_remittance_items" USING btree ("organization_id","entity_id","vendor_id");--> statement-breakpoint
CREATE INDEX "wht_remittances_period_idx" ON "wht_remittances" USING btree ("organization_id","entity_id","period_month","authority","authority_state");--> statement-breakpoint
CREATE INDEX "wht_remittances_account_idx" ON "wht_remittances" USING btree ("organization_id","collection_account_id","paid_on");--> statement-breakpoint
CREATE INDEX "wht_remittances_entity_paid_idx" ON "wht_remittances" USING btree ("organization_id","entity_id","paid_on");--> statement-breakpoint
CREATE INDEX "wht_remittances_recorded_by_idx" ON "wht_remittances" USING btree ("recorded_by_user_id");--> statement-breakpoint
CREATE INDEX "bill_payments_wht_open_idx" ON "bill_payments" USING btree ("organization_id","entity_id","paid_on","wht_amount") WHERE "bill_payments"."wht_amount" > 0;
