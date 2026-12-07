CREATE TYPE "public"."price_charge_basis" AS ENUM('fixed', 'percent');--> statement-breakpoint
CREATE TYPE "public"."price_charge_due" AS ENUM('with_deposit', 'with_last_instalment');--> statement-breakpoint
CREATE TYPE "public"."price_list_approval_basis" AS ENUM('rule', 'no_rule');--> statement-breakpoint
CREATE TYPE "public"."price_list_status" AS ENUM('draft', 'approved');--> statement-breakpoint
CREATE TYPE "public"."unit_kind" AS ENUM('plot', 'house', 'flat', 'shop', 'other');--> statement-breakpoint
CREATE TYPE "public"."unit_status" AS ENUM('available', 'not_released', 'reserved', 'subscribed', 'allocated', 'handed_over');--> statement-breakpoint
CREATE TABLE "price_list_charges" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"price_list_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"name" text NOT NULL,
	"basis" "price_charge_basis" NOT NULL,
	"amount" numeric(14, 2),
	"percent" numeric(7, 4),
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"due" "price_charge_due" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_list_charges_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "price_list_charges_list_position_unique" UNIQUE("price_list_id","position"),
	CONSTRAINT "price_list_charges_position_range" CHECK ("price_list_charges"."position" between 1 and 10),
	CONSTRAINT "price_list_charges_name_length" CHECK (char_length("price_list_charges"."name") between 1 and 60),
	CONSTRAINT "price_list_charges_terms" CHECK (("price_list_charges"."basis" = 'fixed' and "price_list_charges"."amount" > 0 and "price_list_charges"."percent" is null) or ("price_list_charges"."basis" = 'percent' and "price_list_charges"."percent" > 0 and "price_list_charges"."percent" <= 100 and "price_list_charges"."amount" is null)),
	CONSTRAINT "price_list_charges_ngn" CHECK ("price_list_charges"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "price_list_prices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"price_list_id" uuid NOT NULL,
	"unit_type_id" uuid,
	"unit_id" uuid,
	"price" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_list_prices_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "price_list_prices_one_subject" CHECK (num_nonnulls("price_list_prices"."unit_type_id", "price_list_prices"."unit_id") = 1),
	CONSTRAINT "price_list_prices_positive" CHECK ("price_list_prices"."price" > 0),
	CONSTRAINT "price_list_prices_ngn" CHECK ("price_list_prices"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "price_lists" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"effective_from" date NOT NULL,
	"status" "price_list_status" DEFAULT 'draft' NOT NULL,
	"note" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"approval_basis" "price_list_approval_basis",
	"approval_request_id" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_lists_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "price_lists_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "price_lists_name_length" CHECK (char_length("price_lists"."name") between 2 and 60),
	CONSTRAINT "price_lists_note_length" CHECK ("price_lists"."note" is null or char_length("price_lists"."note") <= 300),
	CONSTRAINT "price_lists_version_positive" CHECK ("price_lists"."version" >= 1),
	CONSTRAINT "price_lists_approved_paired" CHECK (("price_lists"."status" = 'approved') = ("price_lists"."approved_at" is not null) and ("price_lists"."status" = 'approved') = ("price_lists"."approval_basis" is not null)),
	CONSTRAINT "price_lists_rule_has_request" CHECK ("price_lists"."approval_basis" is distinct from 'rule' or "price_lists"."approval_request_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "sales_settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"discount_limit_percent" numeric(5, 2) DEFAULT '5.00' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_settings_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "sales_settings_org_unique" UNIQUE("organization_id"),
	CONSTRAINT "sales_settings_discount_range" CHECK ("sales_settings"."discount_limit_percent" between 0 and 100),
	CONSTRAINT "sales_settings_version_positive" CHECK ("sales_settings"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "unit_types" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" "unit_kind" NOT NULL,
	"bedrooms" smallint,
	"size_sqm" numeric(10, 2) NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_types_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "unit_types_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "unit_types_name_length" CHECK (char_length("unit_types"."name") between 2 and 60),
	CONSTRAINT "unit_types_bedrooms_range" CHECK ("unit_types"."bedrooms" is null or "unit_types"."bedrooms" between 0 and 20),
	CONSTRAINT "unit_types_size_positive" CHECK ("unit_types"."size_sqm" > 0)
);
--> statement-breakpoint
CREATE TABLE "units" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"area_id" uuid,
	"unit_type_id" uuid NOT NULL,
	"number" text NOT NULL,
	"size_sqm" numeric(10, 2) NOT NULL,
	"status" "unit_status" DEFAULT 'available' NOT NULL,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "units_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "units_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "units_number_format" CHECK ("units"."number" ~ '^[A-Za-z0-9][A-Za-z0-9/-]{0,11}$'),
	CONSTRAINT "units_size_positive" CHECK ("units"."size_sqm" > 0),
	CONSTRAINT "units_notes_length" CHECK ("units"."notes" is null or char_length("units"."notes") <= 300),
	CONSTRAINT "units_version_positive" CHECK ("units"."version" >= 1),
	CONSTRAINT "units_archived_unsold" CHECK ("units"."archived_at" is null or "units"."status" in ('available', 'not_released')),
	CONSTRAINT "units_archived_by_only_archived" CHECK ("units"."archived_by_user_id" is null or "units"."archived_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "price_list_charges" ADD CONSTRAINT "price_list_charges_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_charges" ADD CONSTRAINT "price_list_charges_list_fk" FOREIGN KEY ("organization_id","price_list_id") REFERENCES "public"."price_lists"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_prices" ADD CONSTRAINT "price_list_prices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_prices" ADD CONSTRAINT "price_list_prices_list_fk" FOREIGN KEY ("organization_id","project_id","price_list_id") REFERENCES "public"."price_lists"("organization_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_prices" ADD CONSTRAINT "price_list_prices_type_fk" FOREIGN KEY ("organization_id","project_id","unit_type_id") REFERENCES "public"."unit_types"("organization_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_prices" ADD CONSTRAINT "price_list_prices_unit_fk" FOREIGN KEY ("organization_id","project_id","unit_id") REFERENCES "public"."units"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_lists" ADD CONSTRAINT "price_lists_approval_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_types" ADD CONSTRAINT "unit_types_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_types" ADD CONSTRAINT "unit_types_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_types" ADD CONSTRAINT "unit_types_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_area_fk" FOREIGN KEY ("organization_id","project_id","area_id") REFERENCES "public"."project_areas"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_type_fk" FOREIGN KEY ("organization_id","project_id","unit_type_id") REFERENCES "public"."unit_types"("organization_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_prices_list_type_unique" ON "price_list_prices" USING btree ("price_list_id","unit_type_id") WHERE "price_list_prices"."unit_type_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_prices_list_unit_unique" ON "price_list_prices" USING btree ("price_list_id","unit_id") WHERE "price_list_prices"."unit_id" is not null;--> statement-breakpoint
CREATE INDEX "price_list_prices_org_list_idx" ON "price_list_prices" USING btree ("organization_id","price_list_id");--> statement-breakpoint
CREATE INDEX "price_list_prices_org_unit_idx" ON "price_list_prices" USING btree ("organization_id","unit_id");--> statement-breakpoint
CREATE INDEX "price_list_prices_org_type_idx" ON "price_list_prices" USING btree ("organization_id","unit_type_id");--> statement-breakpoint
CREATE UNIQUE INDEX "price_lists_one_draft" ON "price_lists" USING btree ("project_id") WHERE "price_lists"."status" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX "price_lists_approved_date_unique" ON "price_lists" USING btree ("organization_id","project_id","effective_from") WHERE "price_lists"."status" = 'approved';--> statement-breakpoint
CREATE INDEX "price_lists_org_project_created_idx" ON "price_lists" USING btree ("organization_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "price_lists_approval_request_idx" ON "price_lists" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "price_lists_created_by_idx" ON "price_lists" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "sales_settings_updated_by_idx" ON "sales_settings" USING btree ("updated_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "unit_types_project_name_unique" ON "unit_types" USING btree ("project_id",lower("name"));--> statement-breakpoint
CREATE INDEX "unit_types_org_project_idx" ON "unit_types" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "unit_types_created_by_idx" ON "unit_types" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "units_project_number_unique" ON "units" USING btree ("project_id",lower("number"));--> statement-breakpoint
CREATE INDEX "units_org_project_status_idx" ON "units" USING btree ("organization_id","project_id","status") WHERE "units"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "units_org_project_type_idx" ON "units" USING btree ("organization_id","project_id","unit_type_id");--> statement-breakpoint
CREATE INDEX "units_org_project_area_idx" ON "units" USING btree ("organization_id","project_id","area_id");--> statement-breakpoint
CREATE INDEX "units_org_updated_idx" ON "units" USING btree ("organization_id","updated_at");--> statement-breakpoint
CREATE INDEX "units_created_by_idx" ON "units" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "units_archived_by_idx" ON "units" USING btree ("archived_by_user_id");