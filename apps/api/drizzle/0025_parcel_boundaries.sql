CREATE TABLE "parcel_boundaries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"parcel_id" uuid NOT NULL,
	"coordinate_system_id" uuid NOT NULL,
	"beacons" jsonb NOT NULL,
	"area_sqm" numeric(14, 2) NOT NULL,
	"survey_plan_area_sqm" numeric(14, 2),
	"ring_wgs84" jsonb NOT NULL,
	"min_lng" numeric(10, 7) NOT NULL,
	"min_lat" numeric(10, 7) NOT NULL,
	"max_lng" numeric(10, 7) NOT NULL,
	"max_lat" numeric(10, 7) NOT NULL,
	"centroid_lng" numeric(10, 7) NOT NULL,
	"centroid_lat" numeric(10, 7) NOT NULL,
	"set_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parcel_boundaries_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "parcel_boundaries_org_parcel_unique" UNIQUE("organization_id","parcel_id"),
	CONSTRAINT "parcel_boundaries_beacon_count" CHECK (jsonb_typeof("parcel_boundaries"."beacons") = 'array' and jsonb_array_length("parcel_boundaries"."beacons") between 3 and 200),
	CONSTRAINT "parcel_boundaries_ring_length" CHECK (jsonb_typeof("parcel_boundaries"."ring_wgs84") = 'array' and jsonb_array_length("parcel_boundaries"."ring_wgs84") = jsonb_array_length("parcel_boundaries"."beacons")),
	CONSTRAINT "parcel_boundaries_bbox_ordered" CHECK ("parcel_boundaries"."min_lng" <= "parcel_boundaries"."max_lng" and "parcel_boundaries"."min_lat" <= "parcel_boundaries"."max_lat"),
	CONSTRAINT "parcel_boundaries_in_nigeria" CHECK ("parcel_boundaries"."min_lng" >= 2.5 and "parcel_boundaries"."max_lng" <= 15 and "parcel_boundaries"."min_lat" >= 3.5 and "parcel_boundaries"."max_lat" <= 14.5
        and "parcel_boundaries"."centroid_lng" between 2.5 and 15 and "parcel_boundaries"."centroid_lat" between 3.5 and 14.5),
	CONSTRAINT "parcel_boundaries_area_positive" CHECK ("parcel_boundaries"."area_sqm" > 0),
	CONSTRAINT "parcel_boundaries_survey_plan_area_positive" CHECK ("parcel_boundaries"."survey_plan_area_sqm" is null or "parcel_boundaries"."survey_plan_area_sqm" > 0)
);
--> statement-breakpoint
CREATE TABLE "coordinate_system_defaults" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"state" text NOT NULL,
	"coordinate_system_code" text NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"source" text NOT NULL,
	"verified_at" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coordinate_system_defaults_dates" CHECK ("coordinate_system_defaults"."effective_to" is null or "coordinate_system_defaults"."effective_to" > "coordinate_system_defaults"."effective_from")
);
--> statement-breakpoint
CREATE TABLE "coordinate_systems" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"version" integer NOT NULL,
	"label" text NOT NULL,
	"epsg" integer,
	"proj4" text NOT NULL,
	"transformation" text NOT NULL,
	"accuracy_m" numeric(6, 2) NOT NULL,
	"use_min_lng" numeric(10, 7) NOT NULL,
	"use_min_lat" numeric(10, 7) NOT NULL,
	"use_max_lng" numeric(10, 7) NOT NULL,
	"use_max_lat" numeric(10, 7) NOT NULL,
	"note" text,
	"source" text NOT NULL,
	"verified_by" text,
	"verified_at" date,
	"offered" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coordinate_systems_code_version_unique" UNIQUE("code","version"),
	CONSTRAINT "coordinate_systems_code_shape" CHECK ("coordinate_systems"."code" ~ '^[a-z0-9_]+$'),
	CONSTRAINT "coordinate_systems_version_positive" CHECK ("coordinate_systems"."version" >= 1),
	CONSTRAINT "coordinate_systems_label_length" CHECK (char_length("coordinate_systems"."label") between 2 and 80),
	CONSTRAINT "coordinate_systems_accuracy" CHECK ("coordinate_systems"."accuracy_m" >= 0),
	CONSTRAINT "coordinate_systems_area_of_use" CHECK ("coordinate_systems"."use_min_lng" < "coordinate_systems"."use_max_lng" and "coordinate_systems"."use_min_lat" < "coordinate_systems"."use_max_lat"),
	CONSTRAINT "coordinate_systems_verified_consistent" CHECK (("coordinate_systems"."verified_by" is null) = ("coordinate_systems"."verified_at" is null))
);
--> statement-breakpoint
ALTER TABLE "parcels" ADD COLUMN "boundary_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "parcel_boundaries" ADD CONSTRAINT "parcel_boundaries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel_boundaries" ADD CONSTRAINT "parcel_boundaries_coordinate_system_id_coordinate_systems_id_fk" FOREIGN KEY ("coordinate_system_id") REFERENCES "public"."coordinate_systems"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel_boundaries" ADD CONSTRAINT "parcel_boundaries_set_by_user_id_users_id_fk" FOREIGN KEY ("set_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel_boundaries" ADD CONSTRAINT "parcel_boundaries_parcel_fk" FOREIGN KEY ("organization_id","parcel_id") REFERENCES "public"."parcels"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "parcel_boundaries_org_lat_idx" ON "parcel_boundaries" USING btree ("organization_id","min_lat","max_lat");--> statement-breakpoint
CREATE INDEX "parcel_boundaries_system_idx" ON "parcel_boundaries" USING btree ("coordinate_system_id");--> statement-breakpoint
CREATE INDEX "parcel_boundaries_set_by_idx" ON "parcel_boundaries" USING btree ("set_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "coordinate_system_defaults_open_unique" ON "coordinate_system_defaults" USING btree ("state") WHERE "coordinate_system_defaults"."effective_to" is null;--> statement-breakpoint
CREATE INDEX "coordinate_system_defaults_state_idx" ON "coordinate_system_defaults" USING btree ("state","effective_from");--> statement-breakpoint
ALTER TABLE "parcels" ADD CONSTRAINT "parcels_boundary_version_not_negative" CHECK ("parcels"."boundary_version" >= 0);