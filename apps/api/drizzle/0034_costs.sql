CREATE TYPE "public"."material_group" AS ENUM('cement_concrete', 'steel', 'blocks_masonry', 'aggregates', 'roofing', 'finishes', 'mep', 'fuel', 'labour', 'other');--> statement-breakpoint
CREATE TYPE "public"."rate_source" AS ENUM('po', 'quote', 'manual');--> statement-breakpoint
CREATE TABLE "boq_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"phase_id" uuid NOT NULL,
	"area_id" uuid,
	"material_id" uuid,
	"item_ref" text,
	"section" text,
	"description" text NOT NULL,
	"specification" text,
	"unit" text NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"rate" numeric(14, 2) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"sort_order" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "boq_items_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "boq_items_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "boq_items_amount" CHECK ("boq_items"."amount" = round("boq_items"."quantity" * "boq_items"."rate", 2)),
	CONSTRAINT "boq_items_quantity_positive" CHECK ("boq_items"."quantity" > 0),
	CONSTRAINT "boq_items_rate_not_negative" CHECK ("boq_items"."rate" >= 0),
	CONSTRAINT "boq_items_currency_ngn" CHECK ("boq_items"."currency" = 'NGN'),
	CONSTRAINT "boq_items_description_length" CHECK (char_length("boq_items"."description") between 2 and 500),
	CONSTRAINT "boq_items_specification_length" CHECK ("boq_items"."specification" is null or char_length("boq_items"."specification") <= 500),
	CONSTRAINT "boq_items_unit_length" CHECK (char_length("boq_items"."unit") between 1 and 16),
	CONSTRAINT "boq_items_item_ref_length" CHECK ("boq_items"."item_ref" is null or char_length("boq_items"."item_ref") <= 20),
	CONSTRAINT "boq_items_section_length" CHECK ("boq_items"."section" is null or char_length("boq_items"."section") <= 120),
	CONSTRAINT "boq_items_version_positive" CHECK ("boq_items"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "material_rates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"material_id" uuid NOT NULL,
	"rate" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"rate_on" date NOT NULL,
	"source" "rate_source" NOT NULL,
	"supplier_name" text,
	"note" text,
	"entered_by_user_id" uuid NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by_user_id" uuid,
	"withdrawn_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "material_rates_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "material_rates_rate_positive" CHECK ("material_rates"."rate" > 0),
	CONSTRAINT "material_rates_currency_ngn" CHECK ("material_rates"."currency" = 'NGN'),
	CONSTRAINT "material_rates_quote_supplier" CHECK ("material_rates"."source" <> 'quote' or "material_rates"."supplier_name" is not null),
	CONSTRAINT "material_rates_supplier_length" CHECK ("material_rates"."supplier_name" is null or char_length("material_rates"."supplier_name") between 2 and 120),
	CONSTRAINT "material_rates_note_length" CHECK ("material_rates"."note" is null or char_length("material_rates"."note") <= 300),
	CONSTRAINT "material_rates_rate_on_past" CHECK ("material_rates"."rate_on" <= ("material_rates"."created_at" at time zone 'Africa/Lagos')::date),
	CONSTRAINT "material_rates_rate_on_floor" CHECK ("material_rates"."rate_on" >= date '2000-01-01'),
	CONSTRAINT "material_rates_withdrawn_fields" CHECK (("material_rates"."withdrawn_at" is null and "material_rates"."withdrawn_by_user_id" is null and "material_rates"."withdrawn_reason" is null) or ("material_rates"."withdrawn_at" is not null and "material_rates"."withdrawn_by_user_id" is not null and char_length("material_rates"."withdrawn_reason") between 3 and 300))
);
--> statement-breakpoint
CREATE TABLE "materials" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"group" "material_group" NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "materials_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "materials_name_length" CHECK (char_length("materials"."name") between 2 and 80),
	CONSTRAINT "materials_unit_length" CHECK (char_length("materials"."unit") between 1 and 16),
	CONSTRAINT "materials_version_positive" CHECK ("materials"."version" >= 1),
	CONSTRAINT "materials_archived_by_only_archived" CHECK ("materials"."archived_by_user_id" is null or "materials"."archived_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "project_phases" ADD COLUMN "budget" numeric(14, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_phases" ADD COLUMN "original_budget" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "budget_baselined_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "budget_baselined_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "boq_items" ADD CONSTRAINT "boq_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_items" ADD CONSTRAINT "boq_items_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_items" ADD CONSTRAINT "boq_items_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_items" ADD CONSTRAINT "boq_items_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_items" ADD CONSTRAINT "boq_items_phase_fk" FOREIGN KEY ("organization_id","project_id","phase_id") REFERENCES "public"."project_phases"("organization_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_items" ADD CONSTRAINT "boq_items_area_fk" FOREIGN KEY ("organization_id","project_id","area_id") REFERENCES "public"."project_areas"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_items" ADD CONSTRAINT "boq_items_material_fk" FOREIGN KEY ("organization_id","material_id") REFERENCES "public"."materials"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_rates" ADD CONSTRAINT "material_rates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_rates" ADD CONSTRAINT "material_rates_entered_by_user_id_users_id_fk" FOREIGN KEY ("entered_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_rates" ADD CONSTRAINT "material_rates_withdrawn_by_user_id_users_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_rates" ADD CONSTRAINT "material_rates_material_fk" FOREIGN KEY ("organization_id","material_id") REFERENCES "public"."materials"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "boq_items_phase_order_idx" ON "boq_items" USING btree ("organization_id","project_id","phase_id","sort_order");--> statement-breakpoint
CREATE INDEX "boq_items_org_material_idx" ON "boq_items" USING btree ("organization_id","material_id") WHERE "boq_items"."material_id" is not null;--> statement-breakpoint
CREATE INDEX "boq_items_area_idx" ON "boq_items" USING btree ("area_id");--> statement-breakpoint
CREATE INDEX "boq_items_created_by_idx" ON "boq_items" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "boq_items_updated_by_idx" ON "boq_items" USING btree ("updated_by_user_id");--> statement-breakpoint
CREATE INDEX "material_rates_latest_idx" ON "material_rates" USING btree ("organization_id","material_id","rate_on" DESC NULLS LAST,"created_at" DESC NULLS LAST) WHERE "material_rates"."withdrawn_at" is null;--> statement-breakpoint
CREATE INDEX "material_rates_history_idx" ON "material_rates" USING btree ("organization_id","material_id","rate_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "material_rates_entered_by_idx" ON "material_rates" USING btree ("entered_by_user_id");--> statement-breakpoint
CREATE INDEX "material_rates_withdrawn_by_idx" ON "material_rates" USING btree ("withdrawn_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "materials_org_name_unique" ON "materials" USING btree ("organization_id",lower("name")) WHERE "materials"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "materials_org_group_idx" ON "materials" USING btree ("organization_id","group") WHERE "materials"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "materials_created_by_idx" ON "materials" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "materials_archived_by_idx" ON "materials" USING btree ("archived_by_user_id");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_budget_baselined_by_user_id_users_id_fk" FOREIGN KEY ("budget_baselined_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "projects_budget_baselined_by_idx" ON "projects" USING btree ("budget_baselined_by_user_id");--> statement-breakpoint
ALTER TABLE "project_phases" ADD CONSTRAINT "project_phases_budget_not_negative" CHECK ("project_phases"."budget" >= 0);--> statement-breakpoint
ALTER TABLE "project_phases" ADD CONSTRAINT "project_phases_original_budget_not_negative" CHECK ("project_phases"."original_budget" is null or "project_phases"."original_budget" >= 0);--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_budget_baselined_paired" CHECK (("projects"."budget_baselined_at" is null) = ("projects"."budget_baselined_by_user_id" is null));