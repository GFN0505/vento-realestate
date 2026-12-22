-- Sales & CRM slice 2 (plan §3): buyers, KYC and per-organization data keys. Generated, with the
-- two functions below added by hand before the columns that use them. Both are IMMUTABLE (so a
-- stored generated column may call them) and have twins in packages/shared: phoneKey()
-- (contacts/phone.ts) and segmentOf() (geo/countries.ts). Parity tests keep each pair equal.

-- The phone's international digits, or null (shared phoneKey's rules, in the same order).
CREATE FUNCTION contact_phone_key(phone text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN k IS NULL OR length(k) < 7 THEN NULL ELSE k END
  FROM (
    SELECT CASE
      WHEN phone ~ '^\s*\+' THEN d
      WHEN d LIKE '00%' THEN substr(d, 3)
      WHEN d ~ '^0[789][01][0-9]{8}$' THEN '234' || substr(d, 2)
      WHEN d ~ '^[789][01][0-9]{8}$' THEN '234' || d
      ELSE d
    END AS k
    FROM (SELECT regexp_replace(phone, '[^0-9]', '', 'g') AS d) digits
  ) keyed
$$;
--> statement-breakpoint
-- Where a contact lives, from the country of residence (shared segmentOf).
CREATE FUNCTION contact_segment(country text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN country IS NULL OR country = '' THEN NULL
    WHEN country = 'NG' THEN 'local'
    WHEN country = 'GB' THEN 'diaspora_uk'
    WHEN country = 'US' THEN 'diaspora_us'
    WHEN country = 'CA' THEN 'diaspora_ca'
    WHEN country = 'AE' THEN 'diaspora_uae'
    ELSE 'other'
  END
$$;
--> statement-breakpoint
CREATE TYPE "public"."kyc_document_kind" AS ENUM('id_scan', 'cac_certificate');--> statement-breakpoint
CREATE TYPE "public"."kyc_id_type" AS ENUM('nin', 'passport', 'drivers_licence');--> statement-breakpoint
CREATE TYPE "public"."kyc_review_outcome" AS ENUM('verified', 'flagged');--> statement-breakpoint
CREATE TYPE "public"."kyc_source_of_funds" AS ENUM('employment', 'business', 'savings_investments', 'gift_inheritance', 'sale_of_property', 'other');--> statement-breakpoint
CREATE TYPE "public"."kyc_status" AS ENUM('not_collected', 'pending', 'verified', 'flagged');--> statement-breakpoint
CREATE TYPE "public"."data_key_purpose" AS ENUM('pii');--> statement-breakpoint
CREATE TYPE "public"."data_key_status" AS ENUM('active', 'retired');--> statement-breakpoint
ALTER TYPE "public"."contact_role" ADD VALUE 'buyer';--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'kyc_document';--> statement-breakpoint
CREATE TABLE "buyer_kyc" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"status" "kyc_status" DEFAULT 'not_collected' NOT NULL,
	"director_name" text,
	"id_type" "kyc_id_type",
	"id_issuing_country" char(2),
	"id_number_ciphertext" "bytea",
	"id_number_key_id" uuid,
	"id_number_hash" "bytea",
	"id_number_last4" text,
	"id_expires_on" date,
	"occupation" text,
	"source_of_funds" "kyc_source_of_funds",
	"source_of_funds_note" text,
	"pep" boolean,
	"pep_note" text,
	"saved_at" timestamp with time zone,
	"saved_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"decision_note" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "buyer_kyc_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "buyer_kyc_org_contact_unique" UNIQUE("organization_id","contact_id"),
	CONSTRAINT "buyer_kyc_id_number_together" CHECK (num_nonnulls("buyer_kyc"."id_number_ciphertext", "buyer_kyc"."id_number_key_id", "buyer_kyc"."id_number_hash", "buyer_kyc"."id_number_last4") in (0, 4)),
	CONSTRAINT "buyer_kyc_hash_length" CHECK ("buyer_kyc"."id_number_hash" is null or octet_length("buyer_kyc"."id_number_hash") = 32),
	CONSTRAINT "buyer_kyc_last4_format" CHECK ("buyer_kyc"."id_number_last4" is null or "buyer_kyc"."id_number_last4" ~ '^[A-Z0-9]{4}$'),
	CONSTRAINT "buyer_kyc_issuing_country" CHECK (("buyer_kyc"."id_issuing_country" is null or "buyer_kyc"."id_type" = 'passport') and ("buyer_kyc"."id_issuing_country" is null or "buyer_kyc"."id_issuing_country" ~ '^[A-Z]{2}$')),
	CONSTRAINT "buyer_kyc_expiry" CHECK ("buyer_kyc"."id_expires_on" is null or "buyer_kyc"."id_type" in ('passport', 'drivers_licence')),
	CONSTRAINT "buyer_kyc_source_of_funds_note" CHECK (("buyer_kyc"."source_of_funds" = 'other') = ("buyer_kyc"."source_of_funds_note" is not null)),
	CONSTRAINT "buyer_kyc_pep_note" CHECK (coalesce("buyer_kyc"."pep", false) = ("buyer_kyc"."pep_note" is not null)),
	CONSTRAINT "buyer_kyc_decided" CHECK ("buyer_kyc"."status" not in ('verified', 'flagged') or ("buyer_kyc"."decided_at" is not null and "buyer_kyc"."decided_by_user_id" is not null and "buyer_kyc"."id_number_hash" is not null)),
	CONSTRAINT "buyer_kyc_collected" CHECK ("buyer_kyc"."status" = 'not_collected' or ("buyer_kyc"."id_type" is not null and "buyer_kyc"."id_number_hash" is not null and "buyer_kyc"."saved_at" is not null and "buyer_kyc"."pep" is not null)),
	CONSTRAINT "buyer_kyc_saved_pair" CHECK (("buyer_kyc"."saved_at" is null) = ("buyer_kyc"."saved_by_user_id" is null)),
	CONSTRAINT "buyer_kyc_director_length" CHECK ("buyer_kyc"."director_name" is null or char_length("buyer_kyc"."director_name") between 2 and 120),
	CONSTRAINT "buyer_kyc_occupation_length" CHECK ("buyer_kyc"."occupation" is null or char_length("buyer_kyc"."occupation") between 2 and 80),
	CONSTRAINT "buyer_kyc_notes_length" CHECK (("buyer_kyc"."source_of_funds_note" is null or char_length("buyer_kyc"."source_of_funds_note") between 3 and 500) and ("buyer_kyc"."pep_note" is null or char_length("buyer_kyc"."pep_note") between 3 and 500) and ("buyer_kyc"."decision_note" is null or char_length("buyer_kyc"."decision_note") between 3 and 500)),
	CONSTRAINT "buyer_kyc_version_positive" CHECK ("buyer_kyc"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "buyer_kyc_documents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"kind" "kyc_document_kind" NOT NULL,
	"file_id" uuid NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"replaced_at" timestamp with time zone,
	"replaced_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "buyer_kyc_documents_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "buyer_kyc_documents_file_unique" UNIQUE("file_id"),
	CONSTRAINT "buyer_kyc_documents_replaced_pair" CHECK (("buyer_kyc_documents"."replaced_at" is null) = ("buyer_kyc_documents"."replaced_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE "buyer_kyc_reviews" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"outcome" "kyc_review_outcome" NOT NULL,
	"note" text,
	"no_other_verifier" boolean DEFAULT false NOT NULL,
	"decided_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "buyer_kyc_reviews_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "buyer_kyc_reviews_flag_note" CHECK ("buyer_kyc_reviews"."outcome" <> 'flagged' or "buyer_kyc_reviews"."note" is not null),
	CONSTRAINT "buyer_kyc_reviews_note_length" CHECK ("buyer_kyc_reviews"."note" is null or char_length("buyer_kyc_reviews"."note") between 3 and 500)
);
--> statement-breakpoint
CREATE TABLE "buyer_profiles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "buyer_profiles_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "buyer_profiles_org_contact_unique" UNIQUE("organization_id","contact_id"),
	CONSTRAINT "buyer_profiles_version_positive" CHECK ("buyer_profiles"."version" >= 1),
	CONSTRAINT "buyer_profiles_archived_by_only_archived" CHECK (("buyer_profiles"."archived_at" is null) = ("buyer_profiles"."archived_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE "organization_data_keys" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"purpose" "data_key_purpose" DEFAULT 'pii' NOT NULL,
	"wrapped_key" "bytea" NOT NULL,
	"kek_id" text NOT NULL,
	"status" "data_key_status" DEFAULT 'active' NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_data_keys_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "organization_data_keys_wrapped_length" CHECK (octet_length("organization_data_keys"."wrapped_key") = 60),
	CONSTRAINT "organization_data_keys_kek_id_format" CHECK ("organization_data_keys"."kek_id" ~ '^k[0-9]{1,4}$'),
	CONSTRAINT "organization_data_keys_retired_at" CHECK (("organization_data_keys"."status" = 'retired') = ("organization_data_keys"."retired_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "statutory_rules" ALTER COLUMN "value" SET DATA TYPE numeric(18, 4);--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "country" char(2);--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "segment" text GENERATED ALWAYS AS (contact_segment(country)) STORED;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "phone_key" text GENERATED ALWAYS AS (contact_phone_key(phone)) STORED;--> statement-breakpoint
ALTER TABLE "buyer_kyc" ADD CONSTRAINT "buyer_kyc_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc" ADD CONSTRAINT "buyer_kyc_saved_by_user_id_users_id_fk" FOREIGN KEY ("saved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc" ADD CONSTRAINT "buyer_kyc_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc" ADD CONSTRAINT "buyer_kyc_buyer_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."buyer_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc" ADD CONSTRAINT "buyer_kyc_data_key_fk" FOREIGN KEY ("organization_id","id_number_key_id") REFERENCES "public"."organization_data_keys"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc_documents" ADD CONSTRAINT "buyer_kyc_documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc_documents" ADD CONSTRAINT "buyer_kyc_documents_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc_documents" ADD CONSTRAINT "buyer_kyc_documents_replaced_by_user_id_users_id_fk" FOREIGN KEY ("replaced_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc_documents" ADD CONSTRAINT "buyer_kyc_documents_kyc_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."buyer_kyc"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc_documents" ADD CONSTRAINT "buyer_kyc_documents_file_fk" FOREIGN KEY ("organization_id","file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc_reviews" ADD CONSTRAINT "buyer_kyc_reviews_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc_reviews" ADD CONSTRAINT "buyer_kyc_reviews_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_kyc_reviews" ADD CONSTRAINT "buyer_kyc_reviews_kyc_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."buyer_kyc"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_profiles" ADD CONSTRAINT "buyer_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_profiles" ADD CONSTRAINT "buyer_profiles_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_profiles" ADD CONSTRAINT "buyer_profiles_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_profiles" ADD CONSTRAINT "buyer_profiles_contact_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."contacts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_data_keys" ADD CONSTRAINT "organization_data_keys_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "buyer_kyc_org_status_idx" ON "buyer_kyc" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "buyer_kyc_org_hash_idx" ON "buyer_kyc" USING btree ("organization_id","id_number_hash") WHERE "buyer_kyc"."id_number_hash" is not null;--> statement-breakpoint
CREATE INDEX "buyer_kyc_key_idx" ON "buyer_kyc" USING btree ("id_number_key_id");--> statement-breakpoint
CREATE INDEX "buyer_kyc_saved_by_idx" ON "buyer_kyc" USING btree ("saved_by_user_id");--> statement-breakpoint
CREATE INDEX "buyer_kyc_decided_by_idx" ON "buyer_kyc" USING btree ("decided_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "buyer_kyc_documents_current_unique" ON "buyer_kyc_documents" USING btree ("organization_id","contact_id","kind") WHERE "buyer_kyc_documents"."replaced_at" is null;--> statement-breakpoint
CREATE INDEX "buyer_kyc_documents_added_by_idx" ON "buyer_kyc_documents" USING btree ("added_by_user_id");--> statement-breakpoint
CREATE INDEX "buyer_kyc_documents_replaced_by_idx" ON "buyer_kyc_documents" USING btree ("replaced_by_user_id");--> statement-breakpoint
CREATE INDEX "buyer_kyc_reviews_contact_idx" ON "buyer_kyc_reviews" USING btree ("organization_id","contact_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "buyer_kyc_reviews_decided_by_idx" ON "buyer_kyc_reviews" USING btree ("decided_by_user_id");--> statement-breakpoint
CREATE INDEX "buyer_profiles_live_idx" ON "buyer_profiles" USING btree ("organization_id","created_at") WHERE "buyer_profiles"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "buyer_profiles_created_by_idx" ON "buyer_profiles" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "buyer_profiles_archived_by_idx" ON "buyer_profiles" USING btree ("archived_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_data_keys_active_unique" ON "organization_data_keys" USING btree ("organization_id","purpose") WHERE "organization_data_keys"."status" = 'active';--> statement-breakpoint
CREATE INDEX "organization_data_keys_kek_idx" ON "organization_data_keys" USING btree ("kek_id");--> statement-breakpoint
CREATE INDEX "contacts_org_phone_key_idx" ON "contacts" USING btree ("organization_id","phone_key") WHERE "contacts"."phone_key" is not null;--> statement-breakpoint
CREATE INDEX "contacts_org_email_idx" ON "contacts" USING btree ("organization_id",lower("email")) WHERE "contacts"."email" is not null;--> statement-breakpoint
CREATE INDEX "contacts_org_segment_idx" ON "contacts" USING btree ("organization_id","segment") WHERE "contacts"."segment" is not null;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_country_format" CHECK ("contacts"."country" is null or "contacts"."country" ~ '^[A-Z]{2}$');--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_city_length" CHECK ("contacts"."city" is null or char_length("contacts"."city") between 1 and 60);--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_time_zone_format" CHECK ("contacts"."time_zone" is null or ("contacts"."time_zone" ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+)*$' and char_length("contacts"."time_zone") <= 60));--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_time_zone_needs_country" CHECK ("contacts"."time_zone" is null or "contacts"."country" is not null);