CREATE TYPE "public"."import_kind" AS ENUM('boq');--> statement-breakpoint
CREATE TYPE "public"."import_row_kind" AS ENUM('item', 'heading', 'subtotal');--> statement-breakpoint
CREATE TYPE "public"."import_row_status" AS ENUM('ready', 'needs_fix', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."import_status" AS ENUM('staged', 'imported', 'undone', 'discarded');--> statement-breakpoint
CREATE TABLE "import_job_rows" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"kind" "import_row_kind" DEFAULT 'item' NOT NULL,
	"status" "import_row_status" DEFAULT 'needs_fix' NOT NULL,
	"cells" jsonb NOT NULL,
	"fixes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"phase" "project_phase",
	"material_id" uuid,
	"new_material_name" text,
	"area_id" uuid,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_job_rows_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "import_job_rows_job_row_unique" UNIQUE("job_id","row_number"),
	CONSTRAINT "import_job_rows_row_number" CHECK ("import_job_rows"."row_number" >= 1),
	CONSTRAINT "import_job_rows_cells_size" CHECK (pg_column_size("import_job_rows"."cells") <= 32768),
	CONSTRAINT "import_job_rows_version_positive" CHECK ("import_job_rows"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "import_jobs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" "import_kind" NOT NULL,
	"project_id" uuid,
	"status" "import_status" DEFAULT 'staged' NOT NULL,
	"file_name" text NOT NULL,
	"file_bytes" integer NOT NULL,
	"file_sha256" char(64) NOT NULL,
	"sheet_name" text,
	"header_row" integer NOT NULL,
	"mapping" jsonb NOT NULL,
	"row_count" integer NOT NULL,
	"summary" jsonb,
	"created_by_user_id" uuid NOT NULL,
	"imported_at" timestamp with time zone,
	"imported_by_user_id" uuid,
	"undo_until" timestamp with time zone,
	"undone_at" timestamp with time zone,
	"undone_by_user_id" uuid,
	"discarded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_jobs_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "import_jobs_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "import_jobs_boq_project" CHECK ("import_jobs"."kind" <> 'boq' or "import_jobs"."project_id" is not null),
	CONSTRAINT "import_jobs_file_name_length" CHECK (char_length("import_jobs"."file_name") between 1 and 200),
	CONSTRAINT "import_jobs_file_bytes" CHECK ("import_jobs"."file_bytes" between 1 and 10485760),
	CONSTRAINT "import_jobs_sha256" CHECK ("import_jobs"."file_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "import_jobs_sheet_name_length" CHECK ("import_jobs"."sheet_name" is null or char_length("import_jobs"."sheet_name") <= 100),
	CONSTRAINT "import_jobs_header_row" CHECK ("import_jobs"."header_row" >= 1),
	CONSTRAINT "import_jobs_row_count" CHECK ("import_jobs"."row_count" between 1 and 5000),
	CONSTRAINT "import_jobs_status_fields" CHECK (("import_jobs"."status" = 'staged' and "import_jobs"."imported_at" is null and "import_jobs"."undone_at" is null and "import_jobs"."discarded_at" is null)
        or ("import_jobs"."status" = 'imported' and "import_jobs"."imported_at" is not null and "import_jobs"."undone_at" is null and "import_jobs"."discarded_at" is null)
        or ("import_jobs"."status" = 'undone' and "import_jobs"."imported_at" is not null and "import_jobs"."undone_at" is not null and "import_jobs"."discarded_at" is null)
        or ("import_jobs"."status" = 'discarded' and "import_jobs"."imported_at" is null and "import_jobs"."undone_at" is null and "import_jobs"."discarded_at" is not null)),
	CONSTRAINT "import_jobs_imported_pair" CHECK (("import_jobs"."imported_at" is null) = ("import_jobs"."imported_by_user_id" is null)
        and ("import_jobs"."imported_at" is null) = ("import_jobs"."undo_until" is null)
        and ("import_jobs"."imported_at" is null) = ("import_jobs"."summary" is null)),
	CONSTRAINT "import_jobs_undone_pair" CHECK (("import_jobs"."undone_at" is null) = ("import_jobs"."undone_by_user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "boq_items" ADD COLUMN "import_job_id" uuid;--> statement-breakpoint
ALTER TABLE "import_job_rows" ADD CONSTRAINT "import_job_rows_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_job_rows" ADD CONSTRAINT "import_job_rows_job_fk" FOREIGN KEY ("organization_id","job_id") REFERENCES "public"."import_jobs"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_job_rows" ADD CONSTRAINT "import_job_rows_material_fk" FOREIGN KEY ("organization_id","material_id") REFERENCES "public"."materials"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_job_rows" ADD CONSTRAINT "import_job_rows_area_fk" FOREIGN KEY ("organization_id","area_id") REFERENCES "public"."project_areas"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_imported_by_user_id_users_id_fk" FOREIGN KEY ("imported_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_undone_by_user_id_users_id_fk" FOREIGN KEY ("undone_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_job_rows_org_job_status_idx" ON "import_job_rows" USING btree ("organization_id","job_id","status","row_number");--> statement-breakpoint
CREATE INDEX "import_job_rows_org_material_idx" ON "import_job_rows" USING btree ("organization_id","material_id") WHERE "import_job_rows"."material_id" is not null;--> statement-breakpoint
CREATE INDEX "import_job_rows_area_idx" ON "import_job_rows" USING btree ("area_id");--> statement-breakpoint
CREATE INDEX "import_jobs_org_project_created_idx" ON "import_jobs" USING btree ("organization_id","project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "import_jobs_staged_idx" ON "import_jobs" USING btree ("organization_id","status","updated_at") WHERE "import_jobs"."status" = 'staged';--> statement-breakpoint
CREATE INDEX "import_jobs_discarded_idx" ON "import_jobs" USING btree ("discarded_at") WHERE "import_jobs"."status" = 'discarded';--> statement-breakpoint
CREATE INDEX "import_jobs_created_by_idx" ON "import_jobs" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "import_jobs_imported_by_idx" ON "import_jobs" USING btree ("imported_by_user_id");--> statement-breakpoint
CREATE INDEX "import_jobs_undone_by_idx" ON "import_jobs" USING btree ("undone_by_user_id");--> statement-breakpoint
ALTER TABLE "boq_items" ADD CONSTRAINT "boq_items_import_job_fk" FOREIGN KEY ("organization_id","project_id","import_job_id") REFERENCES "public"."import_jobs"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "boq_items_org_import_job_idx" ON "boq_items" USING btree ("organization_id","import_job_id") WHERE "boq_items"."import_job_id" is not null;