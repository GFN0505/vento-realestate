CREATE TYPE "public"."contact_kind" AS ENUM('company', 'individual');--> statement-breakpoint
CREATE TYPE "public"."contact_role" AS ENUM('vendor', 'contractor');--> statement-breakpoint
CREATE TYPE "public"."registration_body" AS ENUM('coren', 'corbon', 'arcon', 'other');--> statement-breakpoint
CREATE TYPE "public"."vendor_trade" AS ENUM('cement_blocks', 'steel', 'aggregates', 'roofing', 'finishing', 'electrical', 'plumbing', 'piling_foundations', 'glazing', 'haulage', 'plant_hire', 'other');--> statement-breakpoint
CREATE TYPE "public"."statutory_unit" AS ENUM('percent', 'naira');--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'vendor_certificate';--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'delivery_note';--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'purchase_order_pdf';--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" "contact_kind" NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"address" text,
	"rc_number" text,
	"tin" text,
	"vat_registered" boolean DEFAULT false NOT NULL,
	"roles" "contact_role"[] NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contacts_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "contacts_name_length" CHECK (char_length("contacts"."name") between 2 and 120),
	CONSTRAINT "contacts_phone_length" CHECK ("contacts"."phone" is null or char_length("contacts"."phone") <= 20),
	CONSTRAINT "contacts_email_length" CHECK ("contacts"."email" is null or char_length("contacts"."email") <= 254),
	CONSTRAINT "contacts_address_length" CHECK ("contacts"."address" is null or char_length("contacts"."address") <= 300),
	CONSTRAINT "contacts_rc_number_length" CHECK ("contacts"."rc_number" is null or char_length("contacts"."rc_number") <= 20),
	CONSTRAINT "contacts_tin_company_only" CHECK ("contacts"."kind" = 'company' or "contacts"."tin" is null),
	CONSTRAINT "contacts_tin_length" CHECK ("contacts"."tin" is null or char_length("contacts"."tin") <= 20),
	CONSTRAINT "contacts_roles_present" CHECK (cardinality("contacts"."roles") >= 1),
	CONSTRAINT "contacts_version_positive" CHECK ("contacts"."version" >= 1),
	CONSTRAINT "contacts_archived_by_only_archived" CHECK ("contacts"."archived_by_user_id" is null or "contacts"."archived_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "vendor_profiles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"trades" "vendor_trade"[] NOT NULL,
	"payment_terms" text,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_profiles_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "vendor_profiles_org_contact_unique" UNIQUE("organization_id","contact_id"),
	CONSTRAINT "vendor_profiles_trades_count" CHECK (cardinality("vendor_profiles"."trades") between 1 and 5),
	CONSTRAINT "vendor_profiles_payment_terms_length" CHECK ("vendor_profiles"."payment_terms" is null or char_length("vendor_profiles"."payment_terms") <= 120),
	CONSTRAINT "vendor_profiles_version_positive" CHECK ("vendor_profiles"."version" >= 1),
	CONSTRAINT "vendor_profiles_archived_by_only_archived" CHECK ("vendor_profiles"."archived_by_user_id" is null or "vendor_profiles"."archived_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "vendor_registrations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"body" "registration_body" NOT NULL,
	"body_other" text,
	"number" text NOT NULL,
	"expires_on" date NOT NULL,
	"certificate_file_id" uuid NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by_user_id" uuid,
	"removed_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_registrations_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "vendor_registrations_certificate_unique" UNIQUE("certificate_file_id"),
	CONSTRAINT "vendor_registrations_body_other" CHECK (("vendor_registrations"."body" = 'other') = ("vendor_registrations"."body_other" is not null)),
	CONSTRAINT "vendor_registrations_body_other_length" CHECK ("vendor_registrations"."body_other" is null or char_length("vendor_registrations"."body_other") between 2 and 40),
	CONSTRAINT "vendor_registrations_number_length" CHECK (char_length("vendor_registrations"."number") between 2 and 40),
	CONSTRAINT "vendor_registrations_expiry_floor" CHECK ("vendor_registrations"."expires_on" >= date '2000-01-01'),
	CONSTRAINT "vendor_registrations_removed_fields" CHECK (("vendor_registrations"."removed_at" is null and "vendor_registrations"."removed_by_user_id" is null and "vendor_registrations"."removed_reason" is null) or ("vendor_registrations"."removed_at" is not null and "vendor_registrations"."removed_by_user_id" is not null and char_length("vendor_registrations"."removed_reason") between 3 and 300))
);
--> statement-breakpoint
CREATE TABLE "statutory_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"jurisdiction" text DEFAULT 'NG' NOT NULL,
	"value" numeric(9, 4) NOT NULL,
	"unit" "statutory_unit" NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"source" text NOT NULL,
	"verified_at" timestamp with time zone,
	"verified_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "statutory_rules_code_from_unique" UNIQUE("code","jurisdiction","effective_from"),
	CONSTRAINT "statutory_rules_code_format" CHECK ("statutory_rules"."code" ~ '^[a-z_]+(\.[a-z_]+)+$'),
	CONSTRAINT "statutory_rules_jurisdiction_format" CHECK ("statutory_rules"."jurisdiction" ~ '^[A-Z]{2}$'),
	CONSTRAINT "statutory_rules_effective_order" CHECK ("statutory_rules"."effective_to" is null or "statutory_rules"."effective_to" > "statutory_rules"."effective_from"),
	CONSTRAINT "statutory_rules_source_length" CHECK (char_length("statutory_rules"."source") between 3 and 500),
	CONSTRAINT "statutory_rules_verified_pair" CHECK (("statutory_rules"."verified_at" is null) = ("statutory_rules"."verified_by" is null))
);
--> statement-breakpoint
ALTER TABLE "material_rates" ADD COLUMN "vendor_id" uuid;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD CONSTRAINT "vendor_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD CONSTRAINT "vendor_profiles_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD CONSTRAINT "vendor_profiles_contact_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."contacts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_registrations" ADD CONSTRAINT "vendor_registrations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_registrations" ADD CONSTRAINT "vendor_registrations_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_registrations" ADD CONSTRAINT "vendor_registrations_removed_by_user_id_users_id_fk" FOREIGN KEY ("removed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_registrations" ADD CONSTRAINT "vendor_registrations_vendor_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."vendor_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_registrations" ADD CONSTRAINT "vendor_registrations_certificate_fk" FOREIGN KEY ("organization_id","certificate_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_org_rc_unique" ON "contacts" USING btree ("organization_id",upper("rc_number")) WHERE "contacts"."archived_at" is null and "contacts"."rc_number" is not null;--> statement-breakpoint
CREATE INDEX "contacts_roles_idx" ON "contacts" USING gin ("roles");--> statement-breakpoint
CREATE INDEX "contacts_org_name_idx" ON "contacts" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE INDEX "contacts_created_by_idx" ON "contacts" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "contacts_archived_by_idx" ON "contacts" USING btree ("archived_by_user_id");--> statement-breakpoint
CREATE INDEX "vendor_profiles_live_idx" ON "vendor_profiles" USING btree ("organization_id") WHERE "vendor_profiles"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "vendor_profiles_trades_idx" ON "vendor_profiles" USING gin ("trades");--> statement-breakpoint
CREATE INDEX "vendor_profiles_archived_by_idx" ON "vendor_profiles" USING btree ("archived_by_user_id");--> statement-breakpoint
CREATE INDEX "vendor_registrations_current_idx" ON "vendor_registrations" USING btree ("organization_id","contact_id","body","expires_on" DESC NULLS LAST) WHERE "vendor_registrations"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "vendor_registrations_expiry_idx" ON "vendor_registrations" USING btree ("organization_id","expires_on") WHERE "vendor_registrations"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "vendor_registrations_added_by_idx" ON "vendor_registrations" USING btree ("added_by_user_id");--> statement-breakpoint
CREATE INDEX "vendor_registrations_removed_by_idx" ON "vendor_registrations" USING btree ("removed_by_user_id");--> statement-breakpoint
ALTER TABLE "material_rates" ADD CONSTRAINT "material_rates_vendor_fk" FOREIGN KEY ("organization_id","vendor_id") REFERENCES "public"."vendor_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "material_rates_vendor_idx" ON "material_rates" USING btree ("organization_id","vendor_id","material_id","rate_on" DESC NULLS LAST,"created_at" DESC NULLS LAST) WHERE "material_rates"."withdrawn_at" is null;--> statement-breakpoint
ALTER TABLE "material_rates" ADD CONSTRAINT "material_rates_vendor_named" CHECK ("material_rates"."vendor_id" is null or "material_rates"."supplier_name" is not null);