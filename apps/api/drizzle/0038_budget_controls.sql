CREATE TYPE "public"."baseline_trigger" AS ENUM('construction_started', 'kept_by_person', 'superseded');--> statement-breakpoint
ALTER TYPE "public"."import_status" ADD VALUE 'waiting' BEFORE 'imported';--> statement-breakpoint
CREATE TABLE "budget_baselines" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"trigger" "baseline_trigger" NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"phases" jsonb NOT NULL,
	"reason" text,
	"kept_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_baselines_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "budget_baselines_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "budget_baselines_project_version_unique" UNIQUE("project_id","version"),
	CONSTRAINT "budget_baselines_version_positive" CHECK ("budget_baselines"."version" >= 1),
	CONSTRAINT "budget_baselines_total_not_negative" CHECK ("budget_baselines"."total" >= 0),
	CONSTRAINT "budget_baselines_trigger_version" CHECK (("budget_baselines"."version" = 1) = ("budget_baselines"."trigger"::text <> 'superseded')),
	CONSTRAINT "budget_baselines_reason" CHECK (("budget_baselines"."trigger"::text = 'superseded') = ("budget_baselines"."reason" is not null)
        and ("budget_baselines"."reason" is null or char_length("budget_baselines"."reason") between 10 and 300)),
	CONSTRAINT "budget_baselines_phases_array" CHECK (jsonb_typeof("budget_baselines"."phases") = 'array')
);
--> statement-breakpoint
ALTER TABLE "import_jobs" DROP CONSTRAINT "import_jobs_status_fields";--> statement-breakpoint
ALTER TABLE "approval_requests" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "boq_items" ADD COLUMN "change_id" uuid;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD COLUMN "approval_request_id" uuid;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD COLUMN "last_approval_request_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "budget_baseline_id" uuid;--> statement-breakpoint
ALTER TABLE "budget_baselines" ADD CONSTRAINT "budget_baselines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_baselines" ADD CONSTRAINT "budget_baselines_kept_by_user_id_users_id_fk" FOREIGN KEY ("kept_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_baselines" ADD CONSTRAINT "budget_baselines_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_baselines_org_project_version_idx" ON "budget_baselines" USING btree ("organization_id","project_id","version" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "budget_baselines_kept_by_idx" ON "budget_baselines" USING btree ("kept_by_user_id");--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_approval_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_last_approval_request_fk" FOREIGN KEY ("organization_id","last_approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_budget_baseline_fk" FOREIGN KEY ("organization_id","id","budget_baseline_id") REFERENCES "public"."budget_baselines"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_requests_org_project_pending_idx" ON "approval_requests" USING btree ("organization_id","project_id","action_key","created_at") WHERE "approval_requests"."status" = 'pending' and "approval_requests"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "import_jobs_last_approval_request_idx" ON "import_jobs" USING btree ("organization_id","last_approval_request_id") WHERE "import_jobs"."last_approval_request_id" is not null;--> statement-breakpoint
CREATE INDEX "import_jobs_approval_request_idx" ON "import_jobs" USING btree ("organization_id","approval_request_id") WHERE "import_jobs"."approval_request_id" is not null;--> statement-breakpoint
ALTER TABLE "boq_items" ADD CONSTRAINT "boq_items_org_change_id_unique" UNIQUE("organization_id","change_id");--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_waiting_request" CHECK (("import_jobs"."status"::text <> 'waiting' or "import_jobs"."approval_request_id" is not null)
        and ("import_jobs"."status"::text not in ('staged', 'discarded') or "import_jobs"."approval_request_id" is null));--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_status_fields" CHECK (("import_jobs"."status"::text in ('staged', 'waiting') and "import_jobs"."imported_at" is null and "import_jobs"."undone_at" is null and "import_jobs"."discarded_at" is null)
        or ("import_jobs"."status" = 'imported' and "import_jobs"."imported_at" is not null and "import_jobs"."undone_at" is null and "import_jobs"."discarded_at" is null)
        or ("import_jobs"."status" = 'undone' and "import_jobs"."imported_at" is not null and "import_jobs"."undone_at" is not null and "import_jobs"."discarded_at" is null)
        or ("import_jobs"."status" = 'discarded' and "import_jobs"."imported_at" is null and "import_jobs"."undone_at" is null and "import_jobs"."discarded_at" is not null));--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_budget_baseline_only_baselined" CHECK ("projects"."budget_baseline_id" is null or "projects"."budget_baselined_at" is not null);