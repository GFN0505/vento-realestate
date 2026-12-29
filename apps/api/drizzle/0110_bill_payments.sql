-- Finance slice 9 PR 1 (plan §3, decisions 0062, 0083 and 0084): bill payments and their WHT
-- lines, per company; the paying company's *Small company for WHT* on books_settings; the day a
-- vendor declared itself a small company on vendor_profiles. The guards, the rewritten
-- source-event check, the vendor's declared-on backfill and its check, and the statutory changes
-- are in 0111.
--
-- As 0107: the migrator runs every pending migration in one transaction, and Postgres refuses to
-- use an enum value added in a transaction that hasn't committed. 0111 compares
-- `source_type::text` throughout, so nothing in 0110-0111 needs it today; the value is still added
-- and committed first, then a new transaction opens for the rest of the run, so a later statement
-- that casts 'bill_payment' is safe. IF NOT EXISTS makes a rerun after a later failure safe. Two new enums, two new
-- empty tables, one defaulted column on books_settings and one nullable column on vendor_profiles
-- (catalogue changes only: no rewrite).
ALTER TYPE "public"."ledger_source" ADD VALUE IF NOT EXISTS 'bill_payment';
--> statement-breakpoint
COMMIT;
--> statement-breakpoint
BEGIN;
--> statement-breakpoint
CREATE TYPE "public"."wht_authority" AS ENUM('nrs', 'state');--> statement-breakpoint
CREATE TYPE "public"."wht_exemption" AS ENUM('none_category', 'small_supplier', 'small_payer');--> statement-breakpoint
CREATE TABLE "bill_payment_wht" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"bill_line_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"category" "wht_category" NOT NULL,
	"rule_id" uuid,
	"rate" numeric(7, 4),
	"multiplier_rule_id" uuid,
	"multiplier" numeric(7, 4) DEFAULT '1' NOT NULL,
	"line_amount" numeric(14, 2) NOT NULL,
	"base" numeric(14, 2) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"authority" "wht_authority",
	"authority_state" text,
	"exemption" "wht_exemption",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bill_payment_wht_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "bill_payment_wht_payment_line_unique" UNIQUE("payment_id","bill_line_id"),
	CONSTRAINT "bill_payment_wht_amounts" CHECK ("bill_payment_wht"."base" >= 0 and "bill_payment_wht"."base" <= "bill_payment_wht"."line_amount" and "bill_payment_wht"."amount" >= 0
        and "bill_payment_wht"."multiplier" >= 0),
	CONSTRAINT "bill_payment_wht_none" CHECK ("bill_payment_wht"."category" <> 'none' or ("bill_payment_wht"."exemption" = 'none_category' and "bill_payment_wht"."rule_id" is null
        and "bill_payment_wht"."amount" = 0)),
	CONSTRAINT "bill_payment_wht_exempt" CHECK ("bill_payment_wht"."exemption" is null or ("bill_payment_wht"."amount" = 0 and "bill_payment_wht"."authority" is null)),
	CONSTRAINT "bill_payment_wht_worked" CHECK ("bill_payment_wht"."exemption" is not null or ("bill_payment_wht"."rule_id" is not null and "bill_payment_wht"."rate" is not null
        and "bill_payment_wht"."authority" is not null
        and "bill_payment_wht"."amount" = round("bill_payment_wht"."base" * "bill_payment_wht"."rate" * "bill_payment_wht"."multiplier" / 100, 2))),
	CONSTRAINT "bill_payment_wht_state" CHECK (coalesce("bill_payment_wht"."authority" = 'state', false) = ("bill_payment_wht"."authority_state" is not null)
        and ("bill_payment_wht"."authority_state" is null or "bill_payment_wht"."authority_state" in ('Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara'))),
	CONSTRAINT "bill_payment_wht_multiplier_rule" CHECK (("bill_payment_wht"."multiplier_rule_id" is null) = ("bill_payment_wht"."multiplier" = 1)),
	CONSTRAINT "bill_payment_wht_rate_pair" CHECK (("bill_payment_wht"."rule_id" is null) = ("bill_payment_wht"."rate" is null))
);
--> statement-breakpoint
CREATE TABLE "bill_payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"paid_on" date NOT NULL,
	"collection_account_id" uuid NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"bank_reference" text,
	"note" text,
	"settled" numeric(14, 2) NOT NULL,
	"wht_amount" numeric(14, 2) NOT NULL,
	"bank_amount" numeric(14, 2) NOT NULL,
	"settles_rest" boolean NOT NULL,
	"payee_kind" "contact_kind" NOT NULL,
	"payee_resident" boolean NOT NULL,
	"payee_state" text,
	"payee_has_tax_id" boolean NOT NULL,
	"payee_tax_id_last4" text,
	"payee_small_declared" boolean NOT NULL,
	"payer_small_company" boolean NOT NULL,
	"month_before" numeric(14, 2) DEFAULT '0' NOT NULL,
	"small_limit_rule_id" uuid,
	"request_key" uuid NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bill_payments_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "bill_payments_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "bill_payments_org_bill_id_unique" UNIQUE("organization_id","bill_id","id"),
	CONSTRAINT "bill_payments_org_entity_bill_id_unique" UNIQUE("organization_id","entity_id","bill_id","id"),
	CONSTRAINT "bill_payments_request_key_unique" UNIQUE("organization_id","request_key"),
	CONSTRAINT "bill_payments_currency_ngn" CHECK ("bill_payments"."currency" = 'NGN'),
	CONSTRAINT "bill_payments_amounts" CHECK ("bill_payments"."settled" > 0 and "bill_payments"."wht_amount" >= 0 and "bill_payments"."bank_amount" > 0
        and "bill_payments"."bank_amount" = "bill_payments"."settled" - "bill_payments"."wht_amount"),
	CONSTRAINT "bill_payments_payee_state" CHECK ("bill_payments"."payee_state" is null or "bill_payments"."payee_state" in ('Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara')),
	CONSTRAINT "bill_payments_payee_tax_id" CHECK (("bill_payments"."payee_tax_id_last4" is null or "bill_payments"."payee_tax_id_last4" ~ '^[0-9]{4}$')
        and ("bill_payments"."payee_has_tax_id" or "bill_payments"."payee_tax_id_last4" is null)),
	CONSTRAINT "bill_payments_small_payer" CHECK ("bill_payments"."month_before" >= 0
        and ("bill_payments"."small_limit_rule_id" is null) = (not "bill_payments"."payer_small_company")),
	CONSTRAINT "bill_payments_text_lengths" CHECK (("bill_payments"."bank_reference" is null or char_length("bill_payments"."bank_reference") between 1 and 60)
        and ("bill_payments"."note" is null or char_length("bill_payments"."note") <= 300))
);
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN "small_company_declared_on" date;--> statement-breakpoint
ALTER TABLE "books_settings" ADD COLUMN "wht_small_company" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bill_payment_wht" ADD CONSTRAINT "bill_payment_wht_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payment_wht" ADD CONSTRAINT "bill_payment_wht_rule_id_statutory_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."statutory_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payment_wht" ADD CONSTRAINT "bill_payment_wht_multiplier_rule_id_statutory_rules_id_fk" FOREIGN KEY ("multiplier_rule_id") REFERENCES "public"."statutory_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payment_wht" ADD CONSTRAINT "bill_payment_wht_payment_fk" FOREIGN KEY ("organization_id","entity_id","bill_id","payment_id") REFERENCES "public"."bill_payments"("organization_id","entity_id","bill_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payment_wht" ADD CONSTRAINT "bill_payment_wht_line_fk" FOREIGN KEY ("organization_id","bill_id","bill_line_id") REFERENCES "public"."vendor_bill_lines"("organization_id","bill_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_small_limit_rule_id_statutory_rules_id_fk" FOREIGN KEY ("small_limit_rule_id") REFERENCES "public"."statutory_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_bill_fk" FOREIGN KEY ("organization_id","entity_id","bill_id") REFERENCES "public"."vendor_bills"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_vendor_fk" FOREIGN KEY ("organization_id","vendor_id") REFERENCES "public"."vendor_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_account_fk" FOREIGN KEY ("organization_id","entity_id","collection_account_id","currency") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_payment_wht_authority_idx" ON "bill_payment_wht" USING btree ("organization_id","entity_id","authority","authority_state");--> statement-breakpoint
CREATE INDEX "bill_payment_wht_payment_idx" ON "bill_payment_wht" USING btree ("organization_id","payment_id");--> statement-breakpoint
CREATE INDEX "bill_payment_wht_line_idx" ON "bill_payment_wht" USING btree ("organization_id","bill_line_id");--> statement-breakpoint
CREATE INDEX "bill_payment_wht_rule_idx" ON "bill_payment_wht" USING btree ("rule_id");--> statement-breakpoint
CREATE INDEX "bill_payment_wht_multiplier_rule_idx" ON "bill_payment_wht" USING btree ("multiplier_rule_id");--> statement-breakpoint
CREATE INDEX "bill_payments_entity_paid_idx" ON "bill_payments" USING btree ("organization_id","entity_id","paid_on");--> statement-breakpoint
CREATE INDEX "bill_payments_vendor_paid_idx" ON "bill_payments" USING btree ("organization_id","entity_id","vendor_id","paid_on");--> statement-breakpoint
CREATE INDEX "bill_payments_bill_idx" ON "bill_payments" USING btree ("organization_id","bill_id");--> statement-breakpoint
CREATE INDEX "bill_payments_account_idx" ON "bill_payments" USING btree ("organization_id","collection_account_id","paid_on");--> statement-breakpoint
CREATE INDEX "bill_payments_recorded_by_idx" ON "bill_payments" USING btree ("recorded_by_user_id");--> statement-breakpoint
CREATE INDEX "bill_payments_limit_rule_idx" ON "bill_payments" USING btree ("small_limit_rule_id");
