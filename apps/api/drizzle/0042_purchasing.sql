CREATE TYPE "public"."material_request_status" AS ENUM('open', 'ordered', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."po_approval_basis" AS ENUM('no_rule', 'rule');--> statement-breakpoint
CREATE TYPE "public"."po_line_kind" AS ENUM('goods', 'work');--> statement-breakpoint
CREATE TYPE "public"."purchase_order_status" AS ENUM('draft', 'approved', 'partially_received', 'received', 'closed', 'cancelled');--> statement-breakpoint
CREATE TABLE "material_request_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"boq_item_id" uuid,
	"description" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"purchase_order_line_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "material_request_lines_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "material_request_lines_request_position_unique" UNIQUE("request_id","position"),
	CONSTRAINT "material_request_lines_position" CHECK ("material_request_lines"."position" between 1 and 50),
	CONSTRAINT "material_request_lines_description_length" CHECK (char_length("material_request_lines"."description") between 2 and 500),
	CONSTRAINT "material_request_lines_unit_length" CHECK (char_length("material_request_lines"."unit") between 1 and 16),
	CONSTRAINT "material_request_lines_quantity_positive" CHECK ("material_request_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "material_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"status" "material_request_status" DEFAULT 'open' NOT NULL,
	"needed_by" date NOT NULL,
	"area_id" uuid,
	"note" text,
	"requested_by_user_id" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_user_id" uuid,
	"cancelled_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "material_requests_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "material_requests_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "material_requests_org_reference_unique" UNIQUE("organization_id","reference"),
	CONSTRAINT "material_requests_reference_format" CHECK ("material_requests"."reference" ~ '^MR-[0-9]{4,}$'),
	CONSTRAINT "material_requests_note_length" CHECK ("material_requests"."note" is null or char_length("material_requests"."note") <= 500),
	CONSTRAINT "material_requests_version_positive" CHECK ("material_requests"."version" >= 1),
	CONSTRAINT "material_requests_cancelled_fields" CHECK (("material_requests"."status" = 'cancelled') = ("material_requests"."cancelled_at" is not null)
        and ("material_requests"."cancelled_at" is null) = ("material_requests"."cancelled_by_user_id" is null)
        and ("material_requests"."cancelled_at" is null) = ("material_requests"."cancelled_reason" is null)
        and ("material_requests"."cancelled_reason" is null or char_length("material_requests"."cancelled_reason") between 3 and 300))
);
--> statement-breakpoint
CREATE TABLE "purchase_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" "po_line_kind" NOT NULL,
	"boq_item_id" uuid,
	"phase_id" uuid NOT NULL,
	"material_id" uuid,
	"description" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"rate" numeric(14, 2) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"boq_rate" numeric(14, 2),
	"library_rate" numeric(14, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_lines_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "purchase_order_lines_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "purchase_order_lines_po_position_unique" UNIQUE("purchase_order_id","position"),
	CONSTRAINT "purchase_order_lines_position" CHECK ("purchase_order_lines"."position" between 1 and 100),
	CONSTRAINT "purchase_order_lines_description_length" CHECK (char_length("purchase_order_lines"."description") between 2 and 500),
	CONSTRAINT "purchase_order_lines_unit_length" CHECK (char_length("purchase_order_lines"."unit") between 1 and 16),
	CONSTRAINT "purchase_order_lines_quantity_positive" CHECK ("purchase_order_lines"."quantity" > 0),
	CONSTRAINT "purchase_order_lines_rate_positive" CHECK ("purchase_order_lines"."rate" > 0),
	CONSTRAINT "purchase_order_lines_amount" CHECK ("purchase_order_lines"."amount" = round("purchase_order_lines"."quantity" * "purchase_order_lines"."rate", 2)),
	CONSTRAINT "purchase_order_lines_boq_rate_not_negative" CHECK ("purchase_order_lines"."boq_rate" is null or "purchase_order_lines"."boq_rate" >= 0),
	CONSTRAINT "purchase_order_lines_library_rate_positive" CHECK ("purchase_order_lines"."library_rate" is null or "purchase_order_lines"."library_rate" > 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"vendor_id" uuid NOT NULL,
	"status" "purchase_order_status" DEFAULT 'draft' NOT NULL,
	"po_date" date NOT NULL,
	"deliver_by" date NOT NULL,
	"area_id" uuid,
	"site_contact_name" text,
	"site_contact_phone" text,
	"payment_terms" text,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"subtotal" numeric(14, 2) NOT NULL,
	"vat_amount" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"vat_rule_id" uuid,
	"vat_rate" numeric(7, 4),
	"approval_basis" "po_approval_basis",
	"approval_request_id" uuid,
	"approved_at" timestamp with time zone,
	"approved_by_user_id" uuid,
	"issued_snapshot" jsonb,
	"pdf_file_id" uuid,
	"closed_at" timestamp with time zone,
	"closed_by_user_id" uuid,
	"closed_reason" text,
	"cancelled_at" timestamp with time zone,
	"cancelled_by_user_id" uuid,
	"cancelled_reason" text,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_orders_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "purchase_orders_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "purchase_orders_org_reference_unique" UNIQUE("organization_id","reference"),
	CONSTRAINT "purchase_orders_pdf_file_unique" UNIQUE("pdf_file_id"),
	CONSTRAINT "purchase_orders_reference_format" CHECK ("purchase_orders"."reference" ~ '^PO-[0-9]{4,}$'),
	CONSTRAINT "purchase_orders_currency_ngn" CHECK ("purchase_orders"."currency" = 'NGN'),
	CONSTRAINT "purchase_orders_deliver_by" CHECK ("purchase_orders"."deliver_by" >= "purchase_orders"."po_date"),
	CONSTRAINT "purchase_orders_subtotal_not_negative" CHECK ("purchase_orders"."subtotal" >= 0),
	CONSTRAINT "purchase_orders_vat" CHECK (("purchase_orders"."vat_rule_id" is null) = ("purchase_orders"."vat_rate" is null)
        and "purchase_orders"."vat_amount" = case when "purchase_orders"."vat_rate" is null then 0
          else round("purchase_orders"."subtotal" * "purchase_orders"."vat_rate" / 100, 2) end),
	CONSTRAINT "purchase_orders_total" CHECK ("purchase_orders"."total" = "purchase_orders"."subtotal" + "purchase_orders"."vat_amount"),
	CONSTRAINT "purchase_orders_site_contact_name_length" CHECK ("purchase_orders"."site_contact_name" is null or char_length("purchase_orders"."site_contact_name") <= 80),
	CONSTRAINT "purchase_orders_site_contact_phone_length" CHECK ("purchase_orders"."site_contact_phone" is null or char_length("purchase_orders"."site_contact_phone") <= 20),
	CONSTRAINT "purchase_orders_payment_terms_length" CHECK ("purchase_orders"."payment_terms" is null or char_length("purchase_orders"."payment_terms") <= 120),
	CONSTRAINT "purchase_orders_version_positive" CHECK ("purchase_orders"."version" >= 1),
	CONSTRAINT "purchase_orders_approved_fields" CHECK (("purchase_orders"."approved_at" is null) = ("purchase_orders"."approved_by_user_id" is null)
        and ("purchase_orders"."approved_at" is null) = ("purchase_orders"."approval_basis" is null)
        and ("purchase_orders"."approved_at" is null) = ("purchase_orders"."issued_snapshot" is null)
        and ("purchase_orders"."approval_basis" is distinct from 'rule' or "purchase_orders"."approval_request_id" is not null)
        and ("purchase_orders"."status" in ('draft', 'cancelled') or "purchase_orders"."approved_at" is not null)
        and ("purchase_orders"."status" <> 'draft' or "purchase_orders"."approved_at" is null)),
	CONSTRAINT "purchase_orders_pdf_issued" CHECK ("purchase_orders"."pdf_file_id" is null or "purchase_orders"."approved_at" is not null),
	CONSTRAINT "purchase_orders_closed_fields" CHECK (("purchase_orders"."status" = 'closed') = ("purchase_orders"."closed_at" is not null)
        and ("purchase_orders"."closed_at" is null) = ("purchase_orders"."closed_by_user_id" is null)
        and ("purchase_orders"."closed_at" is null) = ("purchase_orders"."closed_reason" is null)
        and ("purchase_orders"."closed_reason" is null or char_length("purchase_orders"."closed_reason") between 3 and 300)),
	CONSTRAINT "purchase_orders_cancelled_fields" CHECK (("purchase_orders"."status" = 'cancelled') = ("purchase_orders"."cancelled_at" is not null)
        and ("purchase_orders"."cancelled_at" is null) = ("purchase_orders"."cancelled_by_user_id" is null)
        and ("purchase_orders"."cancelled_at" is null) = ("purchase_orders"."cancelled_reason" is null)
        and ("purchase_orders"."cancelled_reason" is null or char_length("purchase_orders"."cancelled_reason") between 3 and 300))
);
--> statement-breakpoint
ALTER TABLE "material_rates" ADD COLUMN "purchase_order_line_id" uuid;--> statement-breakpoint
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_request_fk" FOREIGN KEY ("organization_id","project_id","request_id") REFERENCES "public"."material_requests"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_boq_item_fk" FOREIGN KEY ("organization_id","project_id","boq_item_id") REFERENCES "public"."boq_items"("organization_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_request_lines" ADD CONSTRAINT "material_request_lines_po_line_fk" FOREIGN KEY ("organization_id","project_id","purchase_order_line_id") REFERENCES "public"."purchase_order_lines"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_requests" ADD CONSTRAINT "material_requests_area_fk" FOREIGN KEY ("organization_id","project_id","area_id") REFERENCES "public"."project_areas"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_po_fk" FOREIGN KEY ("organization_id","project_id","purchase_order_id") REFERENCES "public"."purchase_orders"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_boq_item_fk" FOREIGN KEY ("organization_id","project_id","boq_item_id") REFERENCES "public"."boq_items"("organization_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_phase_fk" FOREIGN KEY ("organization_id","project_id","phase_id") REFERENCES "public"."project_phases"("organization_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_material_fk" FOREIGN KEY ("organization_id","material_id") REFERENCES "public"."materials"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_vat_rule_id_statutory_rules_id_fk" FOREIGN KEY ("vat_rule_id") REFERENCES "public"."statutory_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_closed_by_user_id_users_id_fk" FOREIGN KEY ("closed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_project_fk" FOREIGN KEY ("organization_id","project_id","entity_id") REFERENCES "public"."projects"("organization_id","id","entity_id") ON DELETE no action ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_vendor_fk" FOREIGN KEY ("organization_id","vendor_id") REFERENCES "public"."vendor_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_area_fk" FOREIGN KEY ("organization_id","project_id","area_id") REFERENCES "public"."project_areas"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_approval_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_pdf_file_fk" FOREIGN KEY ("organization_id","pdf_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "material_request_lines_request_idx" ON "material_request_lines" USING btree ("organization_id","request_id","position");--> statement-breakpoint
CREATE INDEX "material_request_lines_boq_item_idx" ON "material_request_lines" USING btree ("organization_id","boq_item_id") WHERE "material_request_lines"."boq_item_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "material_request_lines_po_line_unique" ON "material_request_lines" USING btree ("organization_id","purchase_order_line_id") WHERE "material_request_lines"."purchase_order_line_id" is not null;--> statement-breakpoint
CREATE INDEX "material_requests_project_status_idx" ON "material_requests" USING btree ("organization_id","project_id","status","needed_by");--> statement-breakpoint
CREATE INDEX "material_requests_open_idx" ON "material_requests" USING btree ("organization_id","status","needed_by") WHERE "material_requests"."status" = 'open';--> statement-breakpoint
CREATE INDEX "material_requests_requested_by_idx" ON "material_requests" USING btree ("requested_by_user_id");--> statement-breakpoint
CREATE INDEX "material_requests_cancelled_by_idx" ON "material_requests" USING btree ("cancelled_by_user_id");--> statement-breakpoint
CREATE INDEX "purchase_order_lines_phase_idx" ON "purchase_order_lines" USING btree ("organization_id","project_id","phase_id");--> statement-breakpoint
CREATE INDEX "purchase_order_lines_boq_item_idx" ON "purchase_order_lines" USING btree ("organization_id","boq_item_id") WHERE "purchase_order_lines"."boq_item_id" is not null;--> statement-breakpoint
CREATE INDEX "purchase_order_lines_material_idx" ON "purchase_order_lines" USING btree ("organization_id","material_id") WHERE "purchase_order_lines"."material_id" is not null;--> statement-breakpoint
CREATE INDEX "purchase_orders_project_status_idx" ON "purchase_orders" USING btree ("organization_id","project_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "purchase_orders_vendor_idx" ON "purchase_orders" USING btree ("organization_id","vendor_id","status");--> statement-breakpoint
CREATE INDEX "purchase_orders_open_deliver_by_idx" ON "purchase_orders" USING btree ("organization_id","status","deliver_by") WHERE "purchase_orders"."status" in ('approved', 'partially_received');--> statement-breakpoint
CREATE INDEX "purchase_orders_entity_idx" ON "purchase_orders" USING btree ("organization_id","entity_id","status");--> statement-breakpoint
CREATE INDEX "purchase_orders_org_created_idx" ON "purchase_orders" USING btree ("organization_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "purchase_orders_vat_rule_idx" ON "purchase_orders" USING btree ("vat_rule_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_approval_request_idx" ON "purchase_orders" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_approved_by_idx" ON "purchase_orders" USING btree ("approved_by_user_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_closed_by_idx" ON "purchase_orders" USING btree ("closed_by_user_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_cancelled_by_idx" ON "purchase_orders" USING btree ("cancelled_by_user_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_created_by_idx" ON "purchase_orders" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_updated_by_idx" ON "purchase_orders" USING btree ("updated_by_user_id");--> statement-breakpoint
ALTER TABLE "material_rates" ADD CONSTRAINT "material_rates_po_line_fk" FOREIGN KEY ("organization_id","purchase_order_line_id") REFERENCES "public"."purchase_order_lines"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_rates" ADD CONSTRAINT "material_rates_po_line_unique" UNIQUE("purchase_order_line_id");--> statement-breakpoint
ALTER TABLE "material_rates" ADD CONSTRAINT "material_rates_po_line" CHECK (("material_rates"."source" = 'po') = ("material_rates"."purchase_order_line_id" is not null));