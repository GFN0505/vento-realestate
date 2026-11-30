CREATE TYPE "public"."project_phase" AS ENUM('site_prep', 'substructure', 'superstructure', 'roofing', 'mep', 'finishing', 'external_works', 'handover');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('planning', 'approved', 'in_construction', 'completed', 'handed_over');--> statement-breakpoint
CREATE TYPE "public"."project_type" AS ENUM('residential_estate', 'apartments', 'mixed_use', 'commercial');--> statement-breakpoint
CREATE TABLE "milestone_evidence" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"milestone_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "milestone_evidence_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "milestone_evidence_file_unique" UNIQUE("file_id")
);
--> statement-breakpoint
CREATE TABLE "project_areas" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_areas_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "project_areas_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "project_areas_name_length" CHECK (char_length("project_areas"."name") between 1 and 40),
	CONSTRAINT "project_areas_not_site_wide" CHECK (lower("project_areas"."name") <> 'site-wide')
);
--> statement-breakpoint
CREATE TABLE "project_milestones" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"phase_id" uuid NOT NULL,
	"name" text NOT NULL,
	"planned_on" date NOT NULL,
	"forecast_on" date NOT NULL,
	"done_on" date,
	"done_by_user_id" uuid,
	"done_recorded_at" timestamp with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_milestones_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "project_milestones_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "project_milestones_name_length" CHECK (char_length("project_milestones"."name") between 2 and 120),
	CONSTRAINT "project_milestones_done_fields" CHECK (("project_milestones"."done_on" is null and "project_milestones"."done_by_user_id" is null and "project_milestones"."done_recorded_at" is null) or ("project_milestones"."done_on" is not null and "project_milestones"."done_by_user_id" is not null and "project_milestones"."done_recorded_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "project_parcels" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"parcel_id" uuid NOT NULL,
	"linked_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_parcels_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "project_parcels_project_parcel_unique" UNIQUE("project_id","parcel_id")
);
--> statement-breakpoint
CREATE TABLE "project_phases" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"phase" "project_phase" NOT NULL,
	"planned_start_on" date,
	"planned_end_on" date,
	"actual_start_on" date,
	"actual_end_on" date,
	"percent_complete" smallint DEFAULT 0 NOT NULL,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_phases_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "project_phases_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "project_phases_project_phase_unique" UNIQUE("project_id","phase"),
	CONSTRAINT "project_phases_percent_step" CHECK ("project_phases"."percent_complete" between 0 and 100 and "project_phases"."percent_complete" % 5 = 0),
	CONSTRAINT "project_phases_planned_dates" CHECK (("project_phases"."planned_start_on" is null) = ("project_phases"."planned_end_on" is null) and ("project_phases"."planned_start_on" is null or "project_phases"."planned_start_on" <= "project_phases"."planned_end_on")),
	CONSTRAINT "project_phases_actual_end" CHECK ("project_phases"."actual_end_on" is null or ("project_phases"."percent_complete" = 100 and "project_phases"."actual_start_on" is not null and "project_phases"."actual_start_on" <= "project_phases"."actual_end_on"))
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" "project_type" NOT NULL,
	"status" "project_status" DEFAULT 'planning' NOT NULL,
	"state" text NOT NULL,
	"lga" text NOT NULL,
	"area" text,
	"planned_start_on" date,
	"planned_handover_on" date,
	"planned_units" integer,
	"manager_member_id" uuid,
	"progress_percent" numeric(5, 2) DEFAULT '0' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"plan_version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "projects_org_id_entity_unique" UNIQUE("organization_id","id","entity_id"),
	CONSTRAINT "projects_name_length" CHECK (char_length("projects"."name") between 2 and 120),
	CONSTRAINT "projects_dates_paired" CHECK (("projects"."planned_start_on" is null) = ("projects"."planned_handover_on" is null)),
	CONSTRAINT "projects_dates_ordered" CHECK ("projects"."planned_start_on" is null or "projects"."planned_start_on" <= "projects"."planned_handover_on"),
	CONSTRAINT "projects_dates_after_planning" CHECK ("projects"."status" = 'planning' or "projects"."planned_start_on" is not null),
	CONSTRAINT "projects_planned_units" CHECK ("projects"."planned_units" is null or "projects"."planned_units" between 1 and 100000),
	CONSTRAINT "projects_progress_range" CHECK ("projects"."progress_percent" between 0 and 100),
	CONSTRAINT "projects_version_positive" CHECK ("projects"."version" >= 1 and "projects"."plan_version" >= 1),
	CONSTRAINT "projects_archived_by_only_archived" CHECK ("projects"."archived_by_user_id" is null or "projects"."archived_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "milestone_evidence" ADD CONSTRAINT "milestone_evidence_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_evidence" ADD CONSTRAINT "milestone_evidence_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_evidence" ADD CONSTRAINT "milestone_evidence_milestone_fk" FOREIGN KEY ("organization_id","milestone_id") REFERENCES "public"."project_milestones"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone_evidence" ADD CONSTRAINT "milestone_evidence_file_fk" FOREIGN KEY ("organization_id","file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_areas" ADD CONSTRAINT "project_areas_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_areas" ADD CONSTRAINT "project_areas_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_done_by_user_id_users_id_fk" FOREIGN KEY ("done_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_phase_fk" FOREIGN KEY ("organization_id","project_id","phase_id") REFERENCES "public"."project_phases"("organization_id","project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_parcels" ADD CONSTRAINT "project_parcels_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_parcels" ADD CONSTRAINT "project_parcels_linked_by_user_id_users_id_fk" FOREIGN KEY ("linked_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_parcels" ADD CONSTRAINT "project_parcels_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_parcels" ADD CONSTRAINT "project_parcels_parcel_fk" FOREIGN KEY ("organization_id","parcel_id") REFERENCES "public"."parcels"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_phases" ADD CONSTRAINT "project_phases_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_phases" ADD CONSTRAINT "project_phases_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_phases" ADD CONSTRAINT "project_phases_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_manager_fk" FOREIGN KEY ("organization_id","manager_member_id") REFERENCES "public"."members"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "milestone_evidence_org_milestone_idx" ON "milestone_evidence" USING btree ("organization_id","milestone_id");--> statement-breakpoint
CREATE INDEX "milestone_evidence_added_by_idx" ON "milestone_evidence" USING btree ("added_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_areas_project_name_unique" ON "project_areas" USING btree ("project_id",lower("name")) WHERE "project_areas"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "project_areas_org_project_idx" ON "project_areas" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "project_milestones_org_project_idx" ON "project_milestones" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "project_milestones_phase_idx" ON "project_milestones" USING btree ("phase_id");--> statement-breakpoint
CREATE INDEX "project_milestones_org_forecast_idx" ON "project_milestones" USING btree ("organization_id","forecast_on") WHERE "project_milestones"."done_on" is null;--> statement-breakpoint
CREATE INDEX "project_milestones_org_planned_idx" ON "project_milestones" USING btree ("organization_id","planned_on") WHERE "project_milestones"."done_on" is null;--> statement-breakpoint
CREATE INDEX "project_milestones_done_by_idx" ON "project_milestones" USING btree ("done_by_user_id");--> statement-breakpoint
CREATE INDEX "project_milestones_created_by_idx" ON "project_milestones" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "project_parcels_org_parcel_idx" ON "project_parcels" USING btree ("organization_id","parcel_id");--> statement-breakpoint
CREATE INDEX "project_parcels_linked_by_idx" ON "project_parcels" USING btree ("linked_by_user_id");--> statement-breakpoint
CREATE INDEX "project_phases_org_project_idx" ON "project_phases" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "project_phases_updated_by_idx" ON "project_phases" USING btree ("updated_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_org_name_unique" ON "projects" USING btree ("organization_id",lower("name")) WHERE "projects"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "projects_org_entity_idx" ON "projects" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE INDEX "projects_org_status_idx" ON "projects" USING btree ("organization_id","status") WHERE "projects"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "projects_org_updated_idx" ON "projects" USING btree ("organization_id","updated_at");--> statement-breakpoint
CREATE INDEX "projects_manager_idx" ON "projects" USING btree ("manager_member_id");--> statement-breakpoint
CREATE INDEX "projects_created_by_idx" ON "projects" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "projects_archived_by_idx" ON "projects" USING btree ("archived_by_user_id");--> statement-breakpoint
-- Last, and never used in this transaction (drizzle runs pending migrations in one): guards cast ::text.
ALTER TYPE "public"."file_purpose" ADD VALUE 'milestone_evidence';