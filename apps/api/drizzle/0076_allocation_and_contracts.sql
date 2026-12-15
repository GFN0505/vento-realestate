CREATE TYPE "public"."allocation_end_reason" AS ENUM('cancelled', 'defaulted');--> statement-breakpoint
CREATE TYPE "public"."allocation_source" AS ENUM('letter', 'import');--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'allocation_letter_pdf';--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'sales_contract';--> statement-breakpoint
CREATE TABLE "unit_allocations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"source" "allocation_source" NOT NULL,
	"allocated_on" date NOT NULL,
	"letter_document_id" uuid,
	"import_job_id" uuid,
	"percent_paid" smallint,
	"threshold_percent" smallint,
	"allocated_by_user_id" uuid NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_reason" "allocation_end_reason",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_allocations_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "unit_allocations_letter_source" CHECK (("unit_allocations"."source" = 'letter') = ("unit_allocations"."letter_document_id" is not null)),
	CONSTRAINT "unit_allocations_import_source" CHECK (("unit_allocations"."source" = 'import') = ("unit_allocations"."import_job_id" is not null)),
	CONSTRAINT "unit_allocations_letter_percent" CHECK ("unit_allocations"."source" <> 'letter' or ("unit_allocations"."percent_paid" is not null and "unit_allocations"."threshold_percent" is not null and "unit_allocations"."percent_paid" between 0 and 100 and "unit_allocations"."threshold_percent" between 1 and 100 and "unit_allocations"."percent_paid" >= "unit_allocations"."threshold_percent")),
	CONSTRAINT "unit_allocations_ended_together" CHECK (("unit_allocations"."ended_at" is null) = ("unit_allocations"."ended_reason" is null))
);
--> statement-breakpoint
CREATE TABLE "sales_contract_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"version_no" smallint NOT NULL,
	"file_id" uuid NOT NULL,
	"signed_on" date,
	"note" text,
	"uploaded_by_user_id" uuid NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by_user_id" uuid,
	"removed_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_contract_versions_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "sales_contract_versions_number_unique" UNIQUE("subscription_id","version_no"),
	CONSTRAINT "sales_contract_versions_file_unique" UNIQUE("file_id"),
	CONSTRAINT "sales_contract_versions_number_range" CHECK ("sales_contract_versions"."version_no" between 1 and 20),
	CONSTRAINT "sales_contract_versions_note_length" CHECK ("sales_contract_versions"."note" is null or char_length("sales_contract_versions"."note") between 1 and 300),
	CONSTRAINT "sales_contract_versions_removed_together" CHECK (num_nonnulls("sales_contract_versions"."removed_at", "sales_contract_versions"."removed_by_user_id", "sales_contract_versions"."removed_reason") in (0, 3) and ("sales_contract_versions"."removed_reason" is null or char_length("sales_contract_versions"."removed_reason") between 3 and 300))
);
--> statement-breakpoint
ALTER TABLE "sales_settings" ADD COLUMN "allocation_threshold_percent" smallint DEFAULT 50 NOT NULL;--> statement-breakpoint
-- The allocation's key to its subscription's own unit needs this first (moved up from drizzle-kit's order).
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_org_id_unit_unique" UNIQUE("organization_id","id","unit_id");--> statement-breakpoint
ALTER TABLE "unit_allocations" ADD CONSTRAINT "unit_allocations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_allocations" ADD CONSTRAINT "unit_allocations_allocated_by_user_id_users_id_fk" FOREIGN KEY ("allocated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_allocations" ADD CONSTRAINT "unit_allocations_subscription_unit_fk" FOREIGN KEY ("organization_id","subscription_id","unit_id") REFERENCES "public"."subscriptions"("organization_id","id","unit_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_allocations" ADD CONSTRAINT "unit_allocations_subscription_entity_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_allocations" ADD CONSTRAINT "unit_allocations_unit_fk" FOREIGN KEY ("organization_id","project_id","unit_id") REFERENCES "public"."units"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_allocations" ADD CONSTRAINT "unit_allocations_letter_fk" FOREIGN KEY ("organization_id","letter_document_id") REFERENCES "public"."sales_documents"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_allocations" ADD CONSTRAINT "unit_allocations_import_job_fk" FOREIGN KEY ("organization_id","project_id","import_job_id") REFERENCES "public"."import_jobs"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_contract_versions" ADD CONSTRAINT "sales_contract_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_contract_versions" ADD CONSTRAINT "sales_contract_versions_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_contract_versions" ADD CONSTRAINT "sales_contract_versions_removed_by_user_id_users_id_fk" FOREIGN KEY ("removed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_contract_versions" ADD CONSTRAINT "sales_contract_versions_subscription_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_contract_versions" ADD CONSTRAINT "sales_contract_versions_file_fk" FOREIGN KEY ("organization_id","file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "unit_allocations_one_current_per_unit" ON "unit_allocations" USING btree ("unit_id") WHERE "unit_allocations"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "unit_allocations_one_current_per_subscription" ON "unit_allocations" USING btree ("subscription_id") WHERE "unit_allocations"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "unit_allocations_letter_unique" ON "unit_allocations" USING btree ("letter_document_id");--> statement-breakpoint
CREATE INDEX "unit_allocations_org_subscription_idx" ON "unit_allocations" USING btree ("organization_id","subscription_id");--> statement-breakpoint
CREATE INDEX "unit_allocations_org_project_on_idx" ON "unit_allocations" USING btree ("organization_id","project_id","allocated_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "unit_allocations_import_job_idx" ON "unit_allocations" USING btree ("organization_id","import_job_id") WHERE "unit_allocations"."import_job_id" is not null;--> statement-breakpoint
CREATE INDEX "unit_allocations_allocated_by_idx" ON "unit_allocations" USING btree ("allocated_by_user_id");--> statement-breakpoint
CREATE INDEX "sales_contract_versions_org_subscription_idx" ON "sales_contract_versions" USING btree ("organization_id","subscription_id","version_no" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "sales_contract_versions_uploaded_by_idx" ON "sales_contract_versions" USING btree ("uploaded_by_user_id");--> statement-breakpoint
CREATE INDEX "sales_contract_versions_removed_by_idx" ON "sales_contract_versions" USING btree ("removed_by_user_id");--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_allocation_threshold_range" CHECK ("sales_settings"."allocation_threshold_percent" between 1 and 100);