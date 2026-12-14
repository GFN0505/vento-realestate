ALTER TYPE "public"."import_kind" ADD VALUE 'sales_register';--> statement-breakpoint
ALTER TABLE "import_jobs" DROP CONSTRAINT "import_jobs_boq_project";--> statement-breakpoint
ALTER TABLE "receipts" DROP CONSTRAINT "receipts_kind_fields";--> statement-breakpoint
ALTER TABLE "receipts" ALTER COLUMN "method" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ALTER COLUMN "price_list_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ALTER COLUMN "plan_template_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "buyer_profiles" ADD COLUMN "import_job_id" uuid;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "import_job_id" uuid;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "import_job_id" uuid;--> statement-breakpoint
ALTER TABLE "units" ADD COLUMN "import_job_id" uuid;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "import_job_id" uuid;--> statement-breakpoint
ALTER TABLE "buyer_profiles" ADD CONSTRAINT "buyer_profiles_import_job_fk" FOREIGN KEY ("organization_id","import_job_id") REFERENCES "public"."import_jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_import_job_fk" FOREIGN KEY ("organization_id","import_job_id") REFERENCES "public"."import_jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_import_job_fk" FOREIGN KEY ("organization_id","import_job_id") REFERENCES "public"."import_jobs"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_import_job_fk" FOREIGN KEY ("organization_id","project_id","import_job_id") REFERENCES "public"."import_jobs"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_import_job_fk" FOREIGN KEY ("organization_id","project_id","import_job_id") REFERENCES "public"."import_jobs"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "buyer_profiles_import_job_idx" ON "buyer_profiles" USING btree ("organization_id","import_job_id") WHERE "buyer_profiles"."import_job_id" is not null;--> statement-breakpoint
CREATE INDEX "contacts_import_job_idx" ON "contacts" USING btree ("organization_id","import_job_id") WHERE "contacts"."import_job_id" is not null;--> statement-breakpoint
CREATE INDEX "receipts_import_job_idx" ON "receipts" USING btree ("organization_id","import_job_id") WHERE "receipts"."import_job_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "receipts_one_opening_per_subscription" ON "receipts" USING btree ("organization_id","subscription_id") WHERE "receipts"."kind" = 'opening';--> statement-breakpoint
CREATE INDEX "units_import_job_idx" ON "units" USING btree ("organization_id","import_job_id") WHERE "units"."import_job_id" is not null;--> statement-breakpoint
CREATE INDEX "subscriptions_import_job_idx" ON "subscriptions" USING btree ("organization_id","import_job_id") WHERE "subscriptions"."import_job_id" is not null;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_project_needed" CHECK ("import_jobs"."kind"::text not in ('boq', 'sales_register') or "import_jobs"."project_id" is not null);--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_kind_fields" CHECK (("receipts"."kind" = 'receipt') = ("receipts"."number" is not null)
        and ("receipts"."kind" = 'receipt') = ("receipts"."method" is not null)
        and ("receipts"."kind" <> 'receipt' or "receipts"."collection_account_id" is not null)
        and ("receipts"."kind" = 'opening') = ("receipts"."import_job_id" is not null)
        and ("receipts"."kind" <> 'opening' or ("receipts"."collection_account_id" is null and "receipts"."bank_reference" is null and "receipts"."held_at" is null)));--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_price_list_or_import" CHECK ("subscriptions"."price_list_id" is not null or "subscriptions"."import_job_id" is not null);--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_template_or_import" CHECK ("subscriptions"."plan_template_id" is not null or "subscriptions"."import_job_id" is not null);