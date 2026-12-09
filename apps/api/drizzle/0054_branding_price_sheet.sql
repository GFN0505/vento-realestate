CREATE TYPE "public"."link_off_reason" AS ENUM('person', 'project_archived', 'company_archived', 'feature_off');--> statement-breakpoint
CREATE TYPE "public"."finish_state" AS ENUM('carcass', 'semi_finished', 'finished');--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'brand_logo';--> statement-breakpoint
CREATE TABLE "brandings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid,
	"logo_file_id" uuid,
	"primary_colour" char(7) NOT NULL,
	"accent_colour" char(7),
	"phone" text,
	"email" text,
	"address" text,
	"website" text,
	"tagline" text,
	"whatsapp" text,
	"instagram" text,
	"facebook" text,
	"x_handle" text,
	"tiktok" text,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brandings_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "brandings_primary_hex" CHECK ("brandings"."primary_colour" ~ '^#[0-9A-F]{6}$'),
	CONSTRAINT "brandings_accent_hex" CHECK ("brandings"."accent_colour" is null or "brandings"."accent_colour" ~ '^#[0-9A-F]{6}$'),
	CONSTRAINT "brandings_tagline_length" CHECK ("brandings"."tagline" is null or char_length("brandings"."tagline") between 1 and 80),
	CONSTRAINT "brandings_phone_length" CHECK ("brandings"."phone" is null or char_length("brandings"."phone") between 1 and 30),
	CONSTRAINT "brandings_email_shape" CHECK ("brandings"."email" is null or (char_length("brandings"."email") <= 254 and position('@' in "brandings"."email") > 1)),
	CONSTRAINT "brandings_address_length" CHECK ("brandings"."address" is null or char_length("brandings"."address") between 1 and 300),
	CONSTRAINT "brandings_website_https" CHECK ("brandings"."website" is null or ("brandings"."website" ~ '^https://' and char_length("brandings"."website") <= 200)),
	CONSTRAINT "brandings_whatsapp_e164" CHECK ("brandings"."whatsapp" is null or "brandings"."whatsapp" ~ '^\+[1-9][0-9]{7,14}$'),
	CONSTRAINT "brandings_handles_shape" CHECK (("brandings"."instagram" is null or "brandings"."instagram" ~ '^[A-Za-z0-9._]{1,30}$')
        and ("brandings"."x_handle" is null or "brandings"."x_handle" ~ '^[A-Za-z0-9._]{1,30}$')
        and ("brandings"."tiktok" is null or "brandings"."tiktok" ~ '^[A-Za-z0-9._]{1,30}$')
        and ("brandings"."facebook" is null or "brandings"."facebook" ~ '^[A-Za-z0-9._ -]{1,50}$')),
	CONSTRAINT "brandings_version_positive" CHECK ("brandings"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "price_sheet_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"token_sealed" "bytea" NOT NULL,
	"token_key_id" uuid NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"turned_off_at" timestamp with time zone,
	"turned_off_by_user_id" uuid,
	"turned_off_reason" "link_off_reason",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_sheet_links_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "price_sheet_links_hash_length" CHECK (octet_length("price_sheet_links"."token_hash") = 32),
	CONSTRAINT "price_sheet_links_turned_off_together" CHECK (("price_sheet_links"."turned_off_at" is null) = ("price_sheet_links"."turned_off_reason" is null) and ("price_sheet_links"."turned_off_by_user_id" is null or "price_sheet_links"."turned_off_at" is not null) and ("price_sheet_links"."turned_off_reason" is distinct from 'person' or "price_sheet_links"."turned_off_by_user_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "image_width" integer;--> statement-breakpoint
ALTER TABLE "files" ADD COLUMN "image_height" integer;--> statement-breakpoint
ALTER TABLE "unit_types" ADD COLUMN "finish_state" "finish_state";--> statement-breakpoint
ALTER TABLE "brandings" ADD CONSTRAINT "brandings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brandings" ADD CONSTRAINT "brandings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brandings" ADD CONSTRAINT "brandings_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brandings" ADD CONSTRAINT "brandings_logo_fk" FOREIGN KEY ("organization_id","logo_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_sheet_links" ADD CONSTRAINT "price_sheet_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_sheet_links" ADD CONSTRAINT "price_sheet_links_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_sheet_links" ADD CONSTRAINT "price_sheet_links_turned_off_by_user_id_users_id_fk" FOREIGN KEY ("turned_off_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_sheet_links" ADD CONSTRAINT "price_sheet_links_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_sheet_links" ADD CONSTRAINT "price_sheet_links_key_fk" FOREIGN KEY ("organization_id","token_key_id") REFERENCES "public"."organization_data_keys"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "brandings_organization_unique" ON "brandings" USING btree ("organization_id") WHERE "brandings"."entity_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "brandings_company_unique" ON "brandings" USING btree ("organization_id","entity_id") WHERE "brandings"."entity_id" is not null;--> statement-breakpoint
CREATE INDEX "brandings_logo_idx" ON "brandings" USING btree ("logo_file_id");--> statement-breakpoint
CREATE INDEX "brandings_updated_by_idx" ON "brandings" USING btree ("updated_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "price_sheet_links_token_hash_unique" ON "price_sheet_links" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "price_sheet_links_one_live" ON "price_sheet_links" USING btree ("organization_id","project_id") WHERE "price_sheet_links"."turned_off_at" is null;--> statement-breakpoint
CREATE INDEX "price_sheet_links_project_idx" ON "price_sheet_links" USING btree ("organization_id","project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "price_sheet_links_created_by_idx" ON "price_sheet_links" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "price_sheet_links_turned_off_by_idx" ON "price_sheet_links" USING btree ("turned_off_by_user_id");--> statement-breakpoint
CREATE INDEX "price_sheet_links_key_idx" ON "price_sheet_links" USING btree ("token_key_id");--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_image_size" CHECK (("files"."image_width" is null) = ("files"."image_height" is null) and coalesce("files"."image_width", 1) > 0 and coalesce("files"."image_height", 1) > 0);