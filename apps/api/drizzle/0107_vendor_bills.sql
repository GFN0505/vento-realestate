-- Finance slice 8 PR 1 (plan §3, decisions 0079–0081): vendor bills, their lines and what each
-- PO line takes from each delivery, per company; and vendor tax details on vendor_profiles (a
-- person's NIN or Tax ID sealed under the organization's data key). The guards, the rewritten
-- source-event and mirror checks for `vendor_bill`, the WHT rules, the accrued-expenses mapping
-- and the default *Approve a bill* rule are in 0108.
--
-- As 0104: the migrator runs every pending migration in one transaction, and Postgres refuses to
-- use an enum value added in a transaction that hasn't committed. 0108 names `vendor_bill`,
-- `voided`, `multiplier`, `accrued_expenses` and `accumulated_depreciation`, so the six new values
-- are added and committed first, then a new transaction opens for the rest of the run. IF NOT EXISTS makes a rerun after a
-- later failure safe. Three new, empty tables; eight nullable or defaulted columns on
-- vendor_profiles (a catalogue change only: no rewrite, the constant defaults are stored in the
-- catalogue) and its three checks, which scan the table under ACCESS EXCLUSIVE until the migrator
-- commits; vendor_profiles is one row per vendor, so the scan is short.
ALTER TYPE "public"."ledger_source" ADD VALUE IF NOT EXISTS 'vendor_bill';
--> statement-breakpoint
ALTER TYPE "public"."ledger_event" ADD VALUE IF NOT EXISTS 'voided';
--> statement-breakpoint
ALTER TYPE "public"."statutory_unit" ADD VALUE IF NOT EXISTS 'multiplier';
--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE IF NOT EXISTS 'vendor_invoice';
--> statement-breakpoint
ALTER TYPE "public"."ledger_posting_role" ADD VALUE IF NOT EXISTS 'accrued_expenses';
--> statement-breakpoint
ALTER TYPE "public"."ledger_posting_role" ADD VALUE IF NOT EXISTS 'accumulated_depreciation';
--> statement-breakpoint
COMMIT;
--> statement-breakpoint
BEGIN;
--> statement-breakpoint
CREATE TYPE "public"."vendor_bill_line_kind" AS ENUM('po', 'project', 'account', 'old_books');--> statement-breakpoint
CREATE TYPE "public"."vendor_bill_status" AS ENUM('draft', 'waiting', 'approved', 'part_paid', 'paid', 'void');--> statement-breakpoint
CREATE TYPE "public"."wht_category" AS ENUM('building_construction', 'other_construction', 'supply_goods', 'professional_services', 'rent', 'interest', 'brokerage', 'directors_fees', 'other_services', 'none');--> statement-breakpoint
CREATE TYPE "public"."vendor_tax_id_form" AS ENUM('nin', 'tax_id');--> statement-breakpoint
CREATE TABLE "vendor_bill_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"kind" "vendor_bill_line_kind" NOT NULL,
	"purchase_order_line_id" uuid,
	"project_id" uuid,
	"phase_id" uuid,
	"cost_role" "ledger_posting_role",
	"account_id" uuid,
	"description" text NOT NULL,
	"unit" text,
	"quantity" numeric(14, 3),
	"rate" numeric(14, 2),
	"po_rate" numeric(14, 2),
	"amount" numeric(14, 2) NOT NULL,
	"vat_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"no_vat_reason" text,
	"wht_category" "wht_category" NOT NULL,
	"cleared_ngn" numeric(14, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_bill_lines_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "vendor_bill_lines_org_bill_id_unique" UNIQUE("organization_id","bill_id","id"),
	CONSTRAINT "vendor_bill_lines_bill_position_unique" UNIQUE("bill_id","position"),
	CONSTRAINT "vendor_bill_lines_by_kind" CHECK (case "vendor_bill_lines"."kind"
        when 'po' then "vendor_bill_lines"."purchase_order_line_id" is not null and "vendor_bill_lines"."project_id" is not null
          and "vendor_bill_lines"."phase_id" is not null and "vendor_bill_lines"."quantity" > 0 and "vendor_bill_lines"."rate" > 0
          and "vendor_bill_lines"."po_rate" is not null and "vendor_bill_lines"."amount" = round("vendor_bill_lines"."quantity" * "vendor_bill_lines"."rate", 2)
          and "vendor_bill_lines"."account_id" is null and "vendor_bill_lines"."cost_role" is null
        when 'project' then "vendor_bill_lines"."project_id" is not null and "vendor_bill_lines"."phase_id" is not null
          and "vendor_bill_lines"."cost_role" in ('wip_construction', 'wip_professional_fees', 'wip_infrastructure')
          and "vendor_bill_lines"."purchase_order_line_id" is null and "vendor_bill_lines"."account_id" is null
          and "vendor_bill_lines"."quantity" is null and "vendor_bill_lines"."rate" is null and "vendor_bill_lines"."po_rate" is null
        when 'account' then "vendor_bill_lines"."account_id" is not null and "vendor_bill_lines"."purchase_order_line_id" is null
          and "vendor_bill_lines"."cost_role" is null and "vendor_bill_lines"."phase_id" is null
          and "vendor_bill_lines"."quantity" is null and "vendor_bill_lines"."rate" is null and "vendor_bill_lines"."po_rate" is null
        when 'old_books' then "vendor_bill_lines"."account_id" is not null and "vendor_bill_lines"."project_id" is null
          and "vendor_bill_lines"."phase_id" is null and "vendor_bill_lines"."purchase_order_line_id" is null and "vendor_bill_lines"."cost_role" is null
          and "vendor_bill_lines"."vat_amount" = 0 and "vendor_bill_lines"."quantity" is null and "vendor_bill_lines"."rate" is null
          and "vendor_bill_lines"."po_rate" is null
        else false end),
	CONSTRAINT "vendor_bill_lines_amounts" CHECK ("vendor_bill_lines"."amount" > 0 and "vendor_bill_lines"."vat_amount" >= 0),
	CONSTRAINT "vendor_bill_lines_no_vat_reason" CHECK ("vendor_bill_lines"."no_vat_reason" is null or (char_length("vendor_bill_lines"."no_vat_reason") between 3 and 120
        and "vendor_bill_lines"."vat_amount" = 0)),
	CONSTRAINT "vendor_bill_lines_cleared" CHECK ("vendor_bill_lines"."cleared_ngn" is null or ("vendor_bill_lines"."kind" = 'po' and "vendor_bill_lines"."cleared_ngn" >= 0)),
	CONSTRAINT "vendor_bill_lines_position" CHECK ("vendor_bill_lines"."position" between 1 and 100),
	CONSTRAINT "vendor_bill_lines_description_length" CHECK (char_length("vendor_bill_lines"."description") between 2 and 500),
	CONSTRAINT "vendor_bill_lines_unit_length" CHECK ("vendor_bill_lines"."unit" is null or char_length("vendor_bill_lines"."unit") between 1 and 16)
);
--> statement-breakpoint
CREATE TABLE "vendor_bill_receipt_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"bill_line_id" uuid NOT NULL,
	"goods_receipt_id" uuid NOT NULL,
	"goods_receipt_line_id" uuid NOT NULL,
	"purchase_order_line_id" uuid NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"cleared_ngn" numeric(14, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_bill_receipt_lines_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "vendor_bill_receipt_lines_line_delivery_unique" UNIQUE("bill_line_id","goods_receipt_line_id"),
	CONSTRAINT "vendor_bill_receipt_lines_quantity" CHECK ("vendor_bill_receipt_lines"."quantity" > 0),
	CONSTRAINT "vendor_bill_receipt_lines_cleared" CHECK ("vendor_bill_receipt_lines"."cleared_ngn" is null or "vendor_bill_receipt_lines"."cleared_ngn" >= 0)
);
--> statement-breakpoint
CREATE TABLE "vendor_bills" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"number" text NOT NULL,
	"vendor_id" uuid NOT NULL,
	"purchase_order_id" uuid,
	"invoice_number" text NOT NULL,
	"invoice_key" text GENERATED ALWAYS AS (translate(regexp_replace(invoice_number, '[\t\n\v\f\r \u00a0\u2007\u202f\u200b-\u200d\ufeff/.-]', '', 'g'), 'abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')) STORED,
	"invoice_date" date NOT NULL,
	"bill_date" date NOT NULL,
	"due_date" date NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"subtotal" numeric(14, 2) NOT NULL,
	"vat_amount" numeric(14, 2) NOT NULL,
	"rounding_amount" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"invoice_total" numeric(14, 2) NOT NULL,
	"vat_rule_id" uuid,
	"vat_rate" numeric(7, 4),
	"vat_on_costs" "vat_on_costs",
	"invoice_file_id" uuid,
	"note" text,
	"status" "vendor_bill_status" DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"approval_request_id" uuid,
	"approved_at" timestamp with time zone,
	"approved_by_user_id" uuid,
	"voided_at" timestamp with time zone,
	"voided_by_user_id" uuid,
	"void_reason" text,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_bills_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "vendor_bills_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "vendor_bills_org_entity_number_unique" UNIQUE("organization_id","entity_id","number"),
	CONSTRAINT "vendor_bills_invoice_file_unique" UNIQUE("invoice_file_id"),
	CONSTRAINT "vendor_bills_number_format" CHECK ("vendor_bills"."number" ~ '^BILL-[0-9]{4,}$'),
	CONSTRAINT "vendor_bills_invoice_number_length" CHECK (char_length("vendor_bills"."invoice_number") between 1 and 40),
	CONSTRAINT "vendor_bills_note_length" CHECK ("vendor_bills"."note" is null or char_length("vendor_bills"."note") <= 300),
	CONSTRAINT "vendor_bills_currency_ngn" CHECK ("vendor_bills"."currency" = 'NGN'),
	CONSTRAINT "vendor_bills_bill_after_invoice" CHECK ("vendor_bills"."bill_date" >= "vendor_bills"."invoice_date"),
	CONSTRAINT "vendor_bills_due_after_invoice" CHECK ("vendor_bills"."due_date" >= "vendor_bills"."invoice_date"),
	CONSTRAINT "vendor_bills_amounts" CHECK ("vendor_bills"."subtotal" >= 0 and "vendor_bills"."vat_amount" >= 0 and "vendor_bills"."total" > 0 and "vendor_bills"."invoice_total" > 0
        and "vendor_bills"."total" = "vendor_bills"."subtotal" + "vendor_bills"."vat_amount" + "vendor_bills"."rounding_amount"
        and "vendor_bills"."rounding_amount" = "vendor_bills"."invoice_total" - ("vendor_bills"."subtotal" + "vendor_bills"."vat_amount")
        and abs("vendor_bills"."rounding_amount") < 1.00),
	CONSTRAINT "vendor_bills_vat_rule_pair" CHECK (("vendor_bills"."vat_rule_id" is null) = ("vendor_bills"."vat_rate" is null)),
	CONSTRAINT "vendor_bills_approved_fields" CHECK (("vendor_bills"."approved_at" is null) = ("vendor_bills"."approved_by_user_id" is null)
        and ("vendor_bills"."approved_at" is null) = ("vendor_bills"."vat_on_costs" is null)
        and ("vendor_bills"."status" not in ('approved', 'part_paid', 'paid') or "vendor_bills"."approved_at" is not null)
        and ("vendor_bills"."status" not in ('draft', 'waiting') or "vendor_bills"."approved_at" is null)),
	CONSTRAINT "vendor_bills_void_fields" CHECK (("vendor_bills"."voided_at" is null) = ("vendor_bills"."voided_by_user_id" is null)
        and ("vendor_bills"."voided_at" is null) = ("vendor_bills"."void_reason" is null)
        and ("vendor_bills"."voided_at" is not null) = ("vendor_bills"."status" = 'void')
        and ("vendor_bills"."void_reason" is null or char_length("vendor_bills"."void_reason") between 3 and 300)),
	CONSTRAINT "vendor_bills_waiting_request" CHECK ("vendor_bills"."status" <> 'waiting' or "vendor_bills"."approval_request_id" is not null),
	CONSTRAINT "vendor_bills_invoice_attached" CHECK ("vendor_bills"."status" in ('draft', 'void') or "vendor_bills"."invoice_file_id" is not null),
	CONSTRAINT "vendor_bills_version_positive" CHECK ("vendor_bills"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN "tax_resident" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN "tax_state" text;--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN "small_business" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN "tax_id_ciphertext" "bytea";--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN "tax_id_key_id" uuid;--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN "tax_id_hash" "bytea";--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN "tax_id_last4" text;--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD COLUMN "tax_id_form" "vendor_tax_id_form";--> statement-breakpoint
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_bill_fk" FOREIGN KEY ("organization_id","entity_id","bill_id") REFERENCES "public"."vendor_bills"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_po_line_fk" FOREIGN KEY ("organization_id","purchase_order_line_id") REFERENCES "public"."purchase_order_lines"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_project_fk" FOREIGN KEY ("organization_id","project_id","entity_id") REFERENCES "public"."projects"("organization_id","id","entity_id") ON DELETE no action ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_phase_fk" FOREIGN KEY ("organization_id","project_id","phase_id") REFERENCES "public"."project_phases"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_account_fk" FOREIGN KEY ("organization_id","entity_id","account_id") REFERENCES "public"."ledger_account_companies"("organization_id","entity_id","account_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_receipt_lines" ADD CONSTRAINT "vendor_bill_receipt_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_receipt_lines" ADD CONSTRAINT "vendor_bill_receipt_lines_bill_line_fk" FOREIGN KEY ("organization_id","bill_id","bill_line_id") REFERENCES "public"."vendor_bill_lines"("organization_id","bill_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_receipt_lines" ADD CONSTRAINT "vendor_bill_receipt_lines_bill_fk" FOREIGN KEY ("organization_id","entity_id","bill_id") REFERENCES "public"."vendor_bills"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_receipt_lines" ADD CONSTRAINT "vendor_bill_receipt_lines_receipt_fk" FOREIGN KEY ("organization_id","goods_receipt_id") REFERENCES "public"."goods_receipts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_receipt_lines" ADD CONSTRAINT "vendor_bill_receipt_lines_receipt_line_fk" FOREIGN KEY ("organization_id","goods_receipt_line_id") REFERENCES "public"."goods_receipt_lines"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_receipt_lines" ADD CONSTRAINT "vendor_bill_receipt_lines_po_line_fk" FOREIGN KEY ("organization_id","purchase_order_line_id") REFERENCES "public"."purchase_order_lines"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_vat_rule_id_statutory_rules_id_fk" FOREIGN KEY ("vat_rule_id") REFERENCES "public"."statutory_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_voided_by_user_id_users_id_fk" FOREIGN KEY ("voided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_books_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."books_settings"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_vendor_fk" FOREIGN KEY ("organization_id","vendor_id") REFERENCES "public"."vendor_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_po_fk" FOREIGN KEY ("organization_id","purchase_order_id") REFERENCES "public"."purchase_orders"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_invoice_file_fk" FOREIGN KEY ("organization_id","invoice_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_approval_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendor_bill_lines_bill_idx" ON "vendor_bill_lines" USING btree ("organization_id","bill_id","position");--> statement-breakpoint
CREATE INDEX "vendor_bill_lines_po_line_idx" ON "vendor_bill_lines" USING btree ("organization_id","purchase_order_line_id") WHERE "vendor_bill_lines"."kind" = 'po';--> statement-breakpoint
CREATE INDEX "vendor_bill_lines_project_idx" ON "vendor_bill_lines" USING btree ("organization_id","project_id") WHERE "vendor_bill_lines"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "vendor_bill_lines_account_idx" ON "vendor_bill_lines" USING btree ("organization_id","account_id") WHERE "vendor_bill_lines"."account_id" is not null;--> statement-breakpoint
CREATE INDEX "vendor_bill_receipt_lines_receipt_line_idx" ON "vendor_bill_receipt_lines" USING btree ("organization_id","goods_receipt_line_id");--> statement-breakpoint
CREATE INDEX "vendor_bill_receipt_lines_receipt_idx" ON "vendor_bill_receipt_lines" USING btree ("organization_id","goods_receipt_id");--> statement-breakpoint
CREATE INDEX "vendor_bill_receipt_lines_bill_idx" ON "vendor_bill_receipt_lines" USING btree ("organization_id","bill_id");--> statement-breakpoint
CREATE INDEX "vendor_bill_receipt_lines_po_line_idx" ON "vendor_bill_receipt_lines" USING btree ("organization_id","purchase_order_line_id");--> statement-breakpoint
CREATE INDEX "vendor_bill_receipt_lines_entity_idx" ON "vendor_bill_receipt_lines" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_bills_invoice_unique" ON "vendor_bills" USING btree ("organization_id","entity_id","vendor_id","invoice_key") WHERE "vendor_bills"."status" <> 'void';--> statement-breakpoint
CREATE INDEX "vendor_bills_entity_status_due_idx" ON "vendor_bills" USING btree ("organization_id","entity_id","status","due_date");--> statement-breakpoint
CREATE INDEX "vendor_bills_open_due_idx" ON "vendor_bills" USING btree ("organization_id","status","due_date") WHERE "vendor_bills"."status" in ('approved', 'part_paid');--> statement-breakpoint
CREATE INDEX "vendor_bills_entity_created_idx" ON "vendor_bills" USING btree ("organization_id","entity_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "vendor_bills_vendor_idx" ON "vendor_bills" USING btree ("organization_id","vendor_id","status");--> statement-breakpoint
CREATE INDEX "vendor_bills_po_idx" ON "vendor_bills" USING btree ("organization_id","purchase_order_id") WHERE "vendor_bills"."purchase_order_id" is not null;--> statement-breakpoint
CREATE INDEX "vendor_bills_approval_request_idx" ON "vendor_bills" USING btree ("organization_id","approval_request_id") WHERE "vendor_bills"."approval_request_id" is not null;--> statement-breakpoint
CREATE INDEX "vendor_bills_vat_rule_idx" ON "vendor_bills" USING btree ("vat_rule_id");--> statement-breakpoint
CREATE INDEX "vendor_bills_approved_by_idx" ON "vendor_bills" USING btree ("approved_by_user_id");--> statement-breakpoint
CREATE INDEX "vendor_bills_voided_by_idx" ON "vendor_bills" USING btree ("voided_by_user_id");--> statement-breakpoint
CREATE INDEX "vendor_bills_created_by_idx" ON "vendor_bills" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "vendor_bills_updated_by_idx" ON "vendor_bills" USING btree ("updated_by_user_id");--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD CONSTRAINT "vendor_profiles_tax_id_key_fk" FOREIGN KEY ("organization_id","tax_id_key_id") REFERENCES "public"."organization_data_keys"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vendor_profiles_tax_id_key_idx" ON "vendor_profiles" USING btree ("organization_id","tax_id_key_id") WHERE "vendor_profiles"."tax_id_key_id" is not null;--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD CONSTRAINT "vendor_profiles_tax_state" CHECK ("vendor_profiles"."tax_state" is null or "vendor_profiles"."tax_state" in ('Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara'));--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD CONSTRAINT "vendor_profiles_tax_id_together" CHECK (("vendor_profiles"."tax_id_ciphertext" is null) = ("vendor_profiles"."tax_id_key_id" is null)
        and ("vendor_profiles"."tax_id_ciphertext" is null) = ("vendor_profiles"."tax_id_hash" is null)
        and ("vendor_profiles"."tax_id_ciphertext" is null) = ("vendor_profiles"."tax_id_last4" is null)
        and ("vendor_profiles"."tax_id_ciphertext" is null) = ("vendor_profiles"."tax_id_form" is null));--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD CONSTRAINT "vendor_profiles_tax_id_shape" CHECK (("vendor_profiles"."tax_id_last4" is null or "vendor_profiles"."tax_id_last4" ~ '^[0-9]{4}$')
        and ("vendor_profiles"."tax_id_hash" is null or octet_length("vendor_profiles"."tax_id_hash") = 32));
