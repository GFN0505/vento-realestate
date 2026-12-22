CREATE TYPE "public"."diary_delay_reason" AS ENUM('weather', 'materials', 'labour', 'power', 'funding', 'approvals', 'other');--> statement-breakpoint
CREATE TYPE "public"."issue_status" AS ENUM('open', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."issue_type" AS ENUM('safety', 'quality', 'other');--> statement-breakpoint
CREATE TYPE "public"."photo_location_source" AS ENUM('photo', 'device', 'none');--> statement-breakpoint
CREATE TYPE "public"."photo_time_source" AS ENUM('photo', 'device');--> statement-breakpoint
CREATE TABLE "diary_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"area_id" uuid,
	"client_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"entry_on" date NOT NULL,
	"work_done" text NOT NULL,
	"phrase_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"workers" integer NOT NULL,
	"delay_reason" "diary_delay_reason",
	"minutes_lost" integer,
	"delay_note" text,
	"latitude" numeric(6, 4),
	"longitude" numeric(7, 4),
	"location_accuracy_m" integer,
	"located_at" timestamp with time zone,
	"saved_on_device_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued" boolean DEFAULT false NOT NULL,
	"device_clock_adjusted" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diary_entries_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "diary_entries_org_project_id_unique" UNIQUE("organization_id","project_id","id"),
	CONSTRAINT "diary_entries_org_client_unique" UNIQUE("organization_id","client_id"),
	CONSTRAINT "diary_entries_work_length" CHECK (char_length("diary_entries"."work_done") between 2 and 2000),
	CONSTRAINT "diary_entries_phrases_count" CHECK (cardinality("diary_entries"."phrase_keys") <= 12),
	CONSTRAINT "diary_entries_workers_range" CHECK ("diary_entries"."workers" between 0 and 2000),
	CONSTRAINT "diary_entries_delay_fields" CHECK (("diary_entries"."delay_reason" is null and "diary_entries"."minutes_lost" is null and "diary_entries"."delay_note" is null) or ("diary_entries"."delay_reason" is not null and "diary_entries"."minutes_lost" is not null)),
	CONSTRAINT "diary_entries_delay_minutes" CHECK ("diary_entries"."minutes_lost" is null or ("diary_entries"."minutes_lost" between 30 and 1440 and "diary_entries"."minutes_lost" % 30 = 0)),
	CONSTRAINT "diary_entries_delay_note" CHECK (("diary_entries"."delay_reason" is distinct from 'other' or "diary_entries"."delay_note" is not null) and ("diary_entries"."delay_note" is null or char_length("diary_entries"."delay_note") between 3 and 300)),
	CONSTRAINT "diary_entries_location_fields" CHECK (("diary_entries"."latitude" is null) = ("diary_entries"."longitude" is null) and ("diary_entries"."latitude" is null) = ("diary_entries"."location_accuracy_m" is null) and ("diary_entries"."latitude" is null) = ("diary_entries"."located_at" is null)),
	CONSTRAINT "diary_entries_location_range" CHECK ("diary_entries"."latitude" is null or ("diary_entries"."latitude" between -90 and 90 and "diary_entries"."longitude" between -180 and 180 and "diary_entries"."location_accuracy_m" between 0 and 100000)),
	CONSTRAINT "diary_entries_saved_before_received" CHECK ("diary_entries"."saved_on_device_at" <= "diary_entries"."received_at"),
	CONSTRAINT "diary_entries_wait_limit" CHECK ("diary_entries"."received_at" - "diary_entries"."saved_on_device_at" <= interval '30 days'),
	CONSTRAINT "diary_entries_unqueued_saved_on_arrival" CHECK ("diary_entries"."queued" or "diary_entries"."received_at" - "diary_entries"."saved_on_device_at" <= interval '10 minutes'),
	CONSTRAINT "diary_entries_entry_on_window" CHECK ("diary_entries"."entry_on" between ("diary_entries"."saved_on_device_at" at time zone 'Africa/Lagos')::date - 7 and ("diary_entries"."saved_on_device_at" at time zone 'Africa/Lagos')::date),
	CONSTRAINT "diary_entries_version_positive" CHECK ("diary_entries"."version" >= 1),
	CONSTRAINT "diary_entries_archived_by_only_archived" CHECK ("diary_entries"."archived_by_user_id" is null or "diary_entries"."archived_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "diary_photos" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"file_id" uuid NOT NULL,
	"thumb_file_id" uuid NOT NULL,
	"taken_at" timestamp with time zone,
	"time_source" "photo_time_source",
	"latitude" numeric(6, 4),
	"longitude" numeric(7, 4),
	"accuracy_m" integer,
	"location_source" "photo_location_source" NOT NULL,
	"hidden_at" timestamp with time zone,
	"hidden_by_user_id" uuid,
	"hidden_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diary_photos_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "diary_photos_org_entry_id_unique" UNIQUE("organization_id","entry_id","id"),
	CONSTRAINT "diary_photos_entry_position_unique" UNIQUE("entry_id","position"),
	CONSTRAINT "diary_photos_position_range" CHECK ("diary_photos"."position" between 0 and 9),
	CONSTRAINT "diary_photos_time_fields" CHECK (("diary_photos"."taken_at" is null) = ("diary_photos"."time_source" is null)),
	CONSTRAINT "diary_photos_location_fields" CHECK (("diary_photos"."location_source" = 'none') = ("diary_photos"."latitude" is null) and ("diary_photos"."latitude" is null) = ("diary_photos"."longitude" is null) and ("diary_photos"."latitude" is null) = ("diary_photos"."accuracy_m" is null)),
	CONSTRAINT "diary_photos_location_range" CHECK ("diary_photos"."latitude" is null or ("diary_photos"."latitude" between -90 and 90 and "diary_photos"."longitude" between -180 and 180 and "diary_photos"."accuracy_m" between 0 and 100000)),
	CONSTRAINT "diary_photos_hidden_fields" CHECK (("diary_photos"."hidden_at" is null and "diary_photos"."hidden_by_user_id" is null and "diary_photos"."hidden_reason" is null) or ("diary_photos"."hidden_at" is not null and "diary_photos"."hidden_by_user_id" is not null and char_length("diary_photos"."hidden_reason") between 3 and 300))
);
--> statement-breakpoint
CREATE TABLE "project_issues" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"photo_id" uuid,
	"type" "issue_type" NOT NULL,
	"description" text NOT NULL,
	"status" "issue_status" DEFAULT 'open' NOT NULL,
	"raised_by_user_id" uuid NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_issues_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "project_issues_entry_unique" UNIQUE("entry_id"),
	CONSTRAINT "project_issues_description_length" CHECK (char_length("project_issues"."description") between 3 and 500),
	CONSTRAINT "project_issues_resolved_fields" CHECK (("project_issues"."status" = 'resolved') = ("project_issues"."resolved_at" is not null and "project_issues"."resolved_by_user_id" is not null)),
	CONSTRAINT "project_issues_unresolved_clear" CHECK ("project_issues"."status" = 'resolved' or ("project_issues"."resolved_at" is null and "project_issues"."resolved_by_user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "diary_entries" ADD CONSTRAINT "diary_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diary_entries" ADD CONSTRAINT "diary_entries_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diary_entries" ADD CONSTRAINT "diary_entries_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diary_entries" ADD CONSTRAINT "diary_entries_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diary_entries" ADD CONSTRAINT "diary_entries_area_fk" FOREIGN KEY ("organization_id","project_id","area_id") REFERENCES "public"."project_areas"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diary_photos" ADD CONSTRAINT "diary_photos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diary_photos" ADD CONSTRAINT "diary_photos_hidden_by_user_id_users_id_fk" FOREIGN KEY ("hidden_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diary_photos" ADD CONSTRAINT "diary_photos_entry_fk" FOREIGN KEY ("organization_id","entry_id") REFERENCES "public"."diary_entries"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diary_photos" ADD CONSTRAINT "diary_photos_file_fk" FOREIGN KEY ("organization_id","file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diary_photos" ADD CONSTRAINT "diary_photos_thumb_file_fk" FOREIGN KEY ("organization_id","thumb_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_issues" ADD CONSTRAINT "project_issues_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_issues" ADD CONSTRAINT "project_issues_raised_by_user_id_users_id_fk" FOREIGN KEY ("raised_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_issues" ADD CONSTRAINT "project_issues_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_issues" ADD CONSTRAINT "project_issues_entry_fk" FOREIGN KEY ("organization_id","project_id","entry_id") REFERENCES "public"."diary_entries"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_issues" ADD CONSTRAINT "project_issues_photo_fk" FOREIGN KEY ("organization_id","entry_id","photo_id") REFERENCES "public"."diary_photos"("organization_id","entry_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "diary_entries_feed_idx" ON "diary_entries" USING btree ("organization_id","project_id","entry_on" DESC NULLS LAST,"received_at" DESC NULLS LAST) WHERE "diary_entries"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "diary_entries_org_day_idx" ON "diary_entries" USING btree ("organization_id","entry_on") WHERE "diary_entries"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "diary_entries_author_idx" ON "diary_entries" USING btree ("organization_id","author_user_id","received_at");--> statement-breakpoint
CREATE INDEX "diary_entries_area_idx" ON "diary_entries" USING btree ("area_id");--> statement-breakpoint
CREATE INDEX "diary_entries_archived_by_idx" ON "diary_entries" USING btree ("archived_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "diary_photos_file_unique" ON "diary_photos" USING btree ("file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "diary_photos_thumb_file_unique" ON "diary_photos" USING btree ("thumb_file_id");--> statement-breakpoint
CREATE INDEX "diary_photos_org_entry_idx" ON "diary_photos" USING btree ("organization_id","entry_id");--> statement-breakpoint
CREATE INDEX "diary_photos_hidden_by_idx" ON "diary_photos" USING btree ("hidden_by_user_id");--> statement-breakpoint
CREATE INDEX "project_issues_org_project_status_idx" ON "project_issues" USING btree ("organization_id","project_id","status");--> statement-breakpoint
CREATE INDEX "project_issues_org_open_idx" ON "project_issues" USING btree ("organization_id","status","raised_at") WHERE "project_issues"."status" = 'open';--> statement-breakpoint
CREATE INDEX "project_issues_photo_idx" ON "project_issues" USING btree ("photo_id");--> statement-breakpoint
CREATE INDEX "project_issues_raised_by_idx" ON "project_issues" USING btree ("raised_by_user_id");--> statement-breakpoint
CREATE INDEX "project_issues_resolved_by_idx" ON "project_issues" USING btree ("resolved_by_user_id");--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'site_photo';