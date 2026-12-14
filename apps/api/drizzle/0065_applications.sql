CREATE TYPE "public"."application_decline_reason" AS ENUM('incomplete', 'duplicate', 'not_a_fit', 'asked_to_stop', 'other');--> statement-breakpoint
CREATE TYPE "public"."application_status" AS ENUM('sent', 'submitted', 'accepted', 'declined', 'expired', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."application_withdrawn_reason" AS ENUM('person', 'replaced', 'locked');--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'application_document';--> statement-breakpoint
CREATE TABLE "application_form_options" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"ask_next_of_kin" boolean DEFAULT false NOT NULL,
	"ask_employer" boolean DEFAULT false NOT NULL,
	"ask_preferred_contact" boolean DEFAULT false NOT NULL,
	"ask_heard_from" boolean DEFAULT false NOT NULL,
	"ask_joint_applicant" boolean DEFAULT false NOT NULL,
	"intro" text,
	"declaration" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_form_options_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "application_form_options_org_entity_unique" UNIQUE("organization_id","entity_id"),
	CONSTRAINT "application_form_options_intro_length" CHECK ("application_form_options"."intro" is null or char_length("application_form_options"."intro") between 1 and 600),
	CONSTRAINT "application_form_options_declaration_length" CHECK (char_length("application_form_options"."declaration") between 20 and 3000),
	CONSTRAINT "application_form_options_version_positive" CHECK ("application_form_options"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "sales_application_details" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "contact_kind" NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	"country" char(2) NOT NULL,
	"address" text NOT NULL,
	"rc_number" text,
	"director_name" text,
	"id_type" "kyc_id_type" NOT NULL,
	"id_issuing_country" char(2),
	"id_expires_on" date,
	"id_number_ciphertext" "bytea",
	"id_number_key_id" uuid,
	"id_number_hash" "bytea",
	"id_number_last4" text NOT NULL,
	"occupation" text,
	"source_of_funds" "kyc_source_of_funds",
	"source_of_funds_note" text,
	"pep" boolean NOT NULL,
	"pep_note" text,
	"answers" jsonb NOT NULL,
	"interest_unit_id" uuid,
	"interest_unit_type_id" uuid,
	"interest_plan_template_id" uuid,
	"declaration_name" text NOT NULL,
	"declared_at" timestamp with time zone NOT NULL,
	"id_scan_file_id" uuid,
	"cac_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_application_details_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "sales_application_details_application_unique" UNIQUE("organization_id","application_id"),
	CONSTRAINT "sales_application_details_id_number_together" CHECK (num_nonnulls("sales_application_details"."id_number_ciphertext", "sales_application_details"."id_number_key_id", "sales_application_details"."id_number_hash") in (0, 3) and ("sales_application_details"."id_number_hash" is null or octet_length("sales_application_details"."id_number_hash") = 32)),
	CONSTRAINT "sales_application_details_last4" CHECK ("sales_application_details"."id_number_last4" ~ '^[A-Z0-9]{4}$'),
	CONSTRAINT "sales_application_details_id_facts" CHECK (("sales_application_details"."id_expires_on" is not null) = ("sales_application_details"."id_type" in ('passport', 'drivers_licence')) and ("sales_application_details"."id_issuing_country" is not null) = ("sales_application_details"."id_type" = 'passport') and ("sales_application_details"."id_issuing_country" is null or "sales_application_details"."id_issuing_country" ~ '^[A-Z]{2}$')),
	CONSTRAINT "sales_application_details_kind" CHECK (case when "sales_application_details"."kind" = 'company' then "sales_application_details"."rc_number" is not null and "sales_application_details"."director_name" is not null and ("sales_application_details"."cac_file_id" is not null or "sales_application_details"."id_scan_file_id" is null) else "sales_application_details"."occupation" is not null and "sales_application_details"."rc_number" is null and "sales_application_details"."director_name" is null and "sales_application_details"."cac_file_id" is null end),
	CONSTRAINT "sales_application_details_notes" CHECK (("sales_application_details"."source_of_funds" = 'other') = ("sales_application_details"."source_of_funds_note" is not null) and "sales_application_details"."pep" = ("sales_application_details"."pep_note" is not null)),
	CONSTRAINT "sales_application_details_lengths" CHECK (char_length("sales_application_details"."name") between 2 and 120 and char_length("sales_application_details"."phone") <= 20 and ("sales_application_details"."email" is null or char_length("sales_application_details"."email") <= 254) and char_length("sales_application_details"."address") between 1 and 300 and ("sales_application_details"."rc_number" is null or char_length("sales_application_details"."rc_number") <= 20) and ("sales_application_details"."director_name" is null or char_length("sales_application_details"."director_name") between 2 and 120) and ("sales_application_details"."occupation" is null or char_length("sales_application_details"."occupation") between 2 and 80) and ("sales_application_details"."source_of_funds_note" is null or char_length("sales_application_details"."source_of_funds_note") between 3 and 500) and ("sales_application_details"."pep_note" is null or char_length("sales_application_details"."pep_note") between 3 and 500)),
	CONSTRAINT "sales_application_details_country" CHECK ("sales_application_details"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "sales_application_details_declaration" CHECK (char_length("sales_application_details"."declaration_name") between 2 and 120),
	CONSTRAINT "sales_application_details_answers" CHECK (jsonb_typeof("sales_application_details"."answers") = 'object'),
	CONSTRAINT "sales_application_details_one_interest" CHECK ("sales_application_details"."interest_unit_id" is null or "sales_application_details"."interest_unit_type_id" is null)
);
--> statement-breakpoint
CREATE TABLE "sales_applications" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"sent_by_user_id" uuid NOT NULL,
	"status" "application_status" DEFAULT 'sent' NOT NULL,
	"prefill_name" text,
	"prefill_phone" text,
	"prefill_unit_id" uuid,
	"prefill_unit_type_id" uuid,
	"prefill_plan_template_id" uuid,
	"form_snapshot" jsonb,
	"opened_at" timestamp with time zone,
	"refused_submits" smallint DEFAULT 0 NOT NULL,
	"submitted_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"decline_reason" "application_decline_reason",
	"decline_note" text,
	"contact_id" uuid,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by_user_id" uuid,
	"withdrawn_reason" "application_withdrawn_reason",
	"replaces_application_id" uuid,
	"erased_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_applications_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "sales_applications_org_id_project_unique" UNIQUE("organization_id","id","project_id"),
	CONSTRAINT "sales_applications_org_number_unique" UNIQUE("organization_id","number"),
	CONSTRAINT "sales_applications_number_positive" CHECK ("sales_applications"."number" >= 1),
	CONSTRAINT "sales_applications_hash_length" CHECK (octet_length("sales_applications"."token_hash") = 32),
	CONSTRAINT "sales_applications_expiry" CHECK ("sales_applications"."expires_at" > "sales_applications"."created_at" and "sales_applications"."expires_at" <= "sales_applications"."created_at" + interval '14 days 1 minute'),
	CONSTRAINT "sales_applications_refused_range" CHECK ("sales_applications"."refused_submits" between 0 and 10),
	CONSTRAINT "sales_applications_one_interest" CHECK ("sales_applications"."prefill_unit_id" is null or "sales_applications"."prefill_unit_type_id" is null),
	CONSTRAINT "sales_applications_prefill_name_length" CHECK ("sales_applications"."prefill_name" is null or char_length("sales_applications"."prefill_name") between 2 and 120),
	CONSTRAINT "sales_applications_prefill_phone" CHECK ("sales_applications"."prefill_phone" is null or "sales_applications"."prefill_phone" ~ '^\+[1-9][0-9]{7,14}$'),
	CONSTRAINT "sales_applications_opened_together" CHECK (("sales_applications"."form_snapshot" is null) = ("sales_applications"."opened_at" is null) and ("sales_applications"."form_snapshot" is null or jsonb_typeof("sales_applications"."form_snapshot") = 'object')),
	CONSTRAINT "sales_applications_submitted" CHECK (("sales_applications"."submitted_at" is not null) = ("sales_applications"."status" in ('submitted', 'accepted', 'declined')) and ("sales_applications"."submitted_at" is null or "sales_applications"."form_snapshot" is not null)),
	CONSTRAINT "sales_applications_decided" CHECK ((("sales_applications"."decided_at" is not null) = ("sales_applications"."status" in ('accepted', 'declined'))) and (("sales_applications"."decided_by_user_id" is not null) = ("sales_applications"."status" in ('accepted', 'declined')))),
	CONSTRAINT "sales_applications_decline_reason" CHECK (("sales_applications"."decline_reason" is not null) = ("sales_applications"."status" = 'declined') and ("sales_applications"."decline_note" is null or "sales_applications"."status" = 'declined')),
	CONSTRAINT "sales_applications_decline_note" CHECK (("sales_applications"."decline_note" is null or char_length("sales_applications"."decline_note") between 3 and 300) and ("sales_applications"."decline_reason" is distinct from 'other' or "sales_applications"."decline_note" is not null or "sales_applications"."erased_at" is not null)),
	CONSTRAINT "sales_applications_accepted_contact" CHECK (("sales_applications"."contact_id" is not null) = ("sales_applications"."status" = 'accepted')),
	CONSTRAINT "sales_applications_withdrawn" CHECK (("sales_applications"."withdrawn_at" is not null) = ("sales_applications"."status" = 'withdrawn') and ("sales_applications"."withdrawn_reason" is not null) = ("sales_applications"."status" = 'withdrawn') and ("sales_applications"."withdrawn_by_user_id" is null or "sales_applications"."status" = 'withdrawn') and ("sales_applications"."status" <> 'withdrawn' or ("sales_applications"."withdrawn_by_user_id" is null) = ("sales_applications"."withdrawn_reason" = 'locked'))),
	CONSTRAINT "sales_applications_erased" CHECK ("sales_applications"."erased_at" is null or ("sales_applications"."status" in ('declined', 'expired', 'withdrawn') and "sales_applications"."prefill_name" is null and "sales_applications"."prefill_phone" is null and "sales_applications"."decline_note" is null)),
	CONSTRAINT "sales_applications_version_positive" CHECK ("sales_applications"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_attached_ready";--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_object_key_layout";--> statement-breakpoint
ALTER TABLE "files" ALTER COLUMN "uploaded_by_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "application_form_options" ADD CONSTRAINT "application_form_options_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_form_options" ADD CONSTRAINT "application_form_options_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_form_options" ADD CONSTRAINT "application_form_options_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_application_details" ADD CONSTRAINT "sales_application_details_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_application_details" ADD CONSTRAINT "sales_application_details_application_fk" FOREIGN KEY ("organization_id","application_id","project_id") REFERENCES "public"."sales_applications"("organization_id","id","project_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_application_details" ADD CONSTRAINT "sales_application_details_key_fk" FOREIGN KEY ("organization_id","id_number_key_id") REFERENCES "public"."organization_data_keys"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_application_details" ADD CONSTRAINT "sales_application_details_id_scan_fk" FOREIGN KEY ("organization_id","id_scan_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_application_details" ADD CONSTRAINT "sales_application_details_cac_fk" FOREIGN KEY ("organization_id","cac_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_application_details" ADD CONSTRAINT "sales_application_details_unit_fk" FOREIGN KEY ("organization_id","project_id","interest_unit_id") REFERENCES "public"."units"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_application_details" ADD CONSTRAINT "sales_application_details_type_fk" FOREIGN KEY ("organization_id","project_id","interest_unit_type_id") REFERENCES "public"."unit_types"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_application_details" ADD CONSTRAINT "sales_application_details_plan_fk" FOREIGN KEY ("organization_id","interest_plan_template_id") REFERENCES "public"."payment_plan_templates"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_applications" ADD CONSTRAINT "sales_applications_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_applications" ADD CONSTRAINT "sales_applications_sent_by_user_id_users_id_fk" FOREIGN KEY ("sent_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_applications" ADD CONSTRAINT "sales_applications_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_applications" ADD CONSTRAINT "sales_applications_withdrawn_by_user_id_users_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_applications" ADD CONSTRAINT "sales_applications_project_fk" FOREIGN KEY ("organization_id","project_id","entity_id") REFERENCES "public"."projects"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_applications" ADD CONSTRAINT "sales_applications_prefill_unit_fk" FOREIGN KEY ("organization_id","project_id","prefill_unit_id") REFERENCES "public"."units"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_applications" ADD CONSTRAINT "sales_applications_prefill_type_fk" FOREIGN KEY ("organization_id","project_id","prefill_unit_type_id") REFERENCES "public"."unit_types"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_applications" ADD CONSTRAINT "sales_applications_prefill_plan_fk" FOREIGN KEY ("organization_id","prefill_plan_template_id") REFERENCES "public"."payment_plan_templates"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_applications" ADD CONSTRAINT "sales_applications_buyer_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."buyer_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_applications" ADD CONSTRAINT "sales_applications_replaces_fk" FOREIGN KEY ("organization_id","replaces_application_id") REFERENCES "public"."sales_applications"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_form_options_updated_by_idx" ON "application_form_options" USING btree ("updated_by_user_id");--> statement-breakpoint
CREATE INDEX "sales_application_details_hash_idx" ON "sales_application_details" USING btree ("organization_id","id_number_hash") WHERE "sales_application_details"."id_number_hash" is not null;--> statement-breakpoint
CREATE INDEX "sales_application_details_key_idx" ON "sales_application_details" USING btree ("id_number_key_id");--> statement-breakpoint
CREATE INDEX "sales_application_details_id_scan_idx" ON "sales_application_details" USING btree ("id_scan_file_id");--> statement-breakpoint
CREATE INDEX "sales_application_details_cac_idx" ON "sales_application_details" USING btree ("cac_file_id");--> statement-breakpoint
CREATE INDEX "sales_application_details_unit_idx" ON "sales_application_details" USING btree ("interest_unit_id");--> statement-breakpoint
CREATE INDEX "sales_application_details_type_idx" ON "sales_application_details" USING btree ("interest_unit_type_id");--> statement-breakpoint
CREATE INDEX "sales_application_details_plan_idx" ON "sales_application_details" USING btree ("interest_plan_template_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_applications_token_hash_unique" ON "sales_applications" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_applications_replaces_unique" ON "sales_applications" USING btree ("replaces_application_id") WHERE "sales_applications"."replaces_application_id" is not null;--> statement-breakpoint
CREATE INDEX "sales_applications_list_idx" ON "sales_applications" USING btree ("organization_id","entity_id","status","submitted_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "sales_applications_project_idx" ON "sales_applications" USING btree ("organization_id","project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "sales_applications_sent_expiry_idx" ON "sales_applications" USING btree ("status","expires_at") WHERE "sales_applications"."status" = 'sent';--> statement-breakpoint
CREATE INDEX "sales_applications_declined_idx" ON "sales_applications" USING btree ("status","decided_at") WHERE "sales_applications"."status" = 'declined' and "sales_applications"."erased_at" is null;--> statement-breakpoint
CREATE INDEX "sales_applications_contact_idx" ON "sales_applications" USING btree ("organization_id","contact_id") WHERE "sales_applications"."contact_id" is not null;--> statement-breakpoint
CREATE INDEX "sales_applications_open_idx" ON "sales_applications" USING btree ("organization_id","status") WHERE "sales_applications"."status" = 'sent';--> statement-breakpoint
CREATE INDEX "sales_applications_sent_by_idx" ON "sales_applications" USING btree ("sent_by_user_id");--> statement-breakpoint
CREATE INDEX "sales_applications_decided_by_idx" ON "sales_applications" USING btree ("decided_by_user_id");--> statement-breakpoint
CREATE INDEX "sales_applications_withdrawn_by_idx" ON "sales_applications" USING btree ("withdrawn_by_user_id");--> statement-breakpoint
CREATE INDEX "sales_applications_prefill_unit_idx" ON "sales_applications" USING btree ("prefill_unit_id");--> statement-breakpoint
CREATE INDEX "sales_applications_prefill_type_idx" ON "sales_applications" USING btree ("prefill_unit_type_id");--> statement-breakpoint
CREATE INDEX "sales_applications_prefill_plan_idx" ON "sales_applications" USING btree ("prefill_plan_template_id");--> statement-breakpoint
CREATE INDEX "files_released_idx" ON "files" USING btree ("id") WHERE "files"."status" = 'deleting' and "files"."attached_at" is not null;--> statement-breakpoint
-- Decision 0047. Each check is added NOT VALID, then validated. Drizzle runs every pending
-- migration in one transaction, so the ACCESS EXCLUSIVE lock DROP CONSTRAINT takes on `files` is
-- held to the end either way: VALIDATE gives no lighter lock here, it only keeps ADD and the full
-- scan as separate steps (the scan is one pass over `files`, small at this stage). The purpose is
-- compared as text: the enum value above was added in this same transaction and can't be used
-- as one yet.
ALTER TABLE "files" ADD CONSTRAINT "files_uploader_or_application" CHECK ("files"."uploaded_by_user_id" is not null or "files"."purpose"::text = 'application_document') NOT VALID;--> statement-breakpoint
ALTER TABLE "files" VALIDATE CONSTRAINT "files_uploader_or_application";--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_attached_ready" CHECK ("files"."attached_at" is null or "files"."status" = 'ready' or ("files"."status" = 'deleting' and "files"."purpose"::text = 'application_document')) NOT VALID;--> statement-breakpoint
ALTER TABLE "files" VALIDATE CONSTRAINT "files_attached_ready";--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_object_key_layout" CHECK ("files"."object_key" = case when "files"."attached_at" is null then 'incoming/' when "files"."purpose"::text = 'application_document' then 'review/' else 'kept/' end || 'org/' || "files"."organization_id" || '/' || "files"."id") NOT VALID;--> statement-breakpoint
ALTER TABLE "files" VALIDATE CONSTRAINT "files_object_key_layout";
