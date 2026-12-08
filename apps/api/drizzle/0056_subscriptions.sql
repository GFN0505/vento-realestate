CREATE TYPE "public"."schedule_row_kind" AS ENUM('deposit', 'charge', 'instalment');--> statement-breakpoint
CREATE TYPE "public"."schedule_void_reason" AS ENUM('lapsed', 'ended', 'rescheduled');--> statement-breakpoint
CREATE TYPE "public"."discount_basis" AS ENUM('none', 'within_limit', 'approved', 'no_rule');--> statement-breakpoint
CREATE TYPE "public"."discount_reason" AS ENUM('outright_payment', 'early_bird', 'repeat_buyer', 'staff', 'other');--> statement-breakpoint
CREATE TYPE "public"."fx_rate_source" AS ENUM('cbn_official', 'bank', 'manual');--> statement-breakpoint
CREATE TYPE "public"."reservation_release_reason" AS ENUM('person', 'discount_not_approved');--> statement-breakpoint
CREATE TYPE "public"."reservation_status" AS ENUM('active', 'converted', 'released', 'expired');--> statement-breakpoint
CREATE TYPE "public"."sales_document_kind" AS ENUM('letter_of_offer', 'allocation_letter');--> statement-breakpoint
CREATE TYPE "public"."sales_document_status" AS ENUM('issued', 'superseded', 'void');--> statement-breakpoint
CREATE TYPE "public"."sales_document_void_reason" AS ENUM('lapsed', 'ended');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('offered', 'active', 'completed', 'lapsed', 'cancelled', 'defaulted');--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'letter_of_offer_pdf';--> statement-breakpoint
CREATE TABLE "schedule_rows" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"version" smallint DEFAULT 1 NOT NULL,
	"position" smallint NOT NULL,
	"kind" "schedule_row_kind" NOT NULL,
	"instalment_number" smallint,
	"subscription_charge_id" uuid,
	"label" text NOT NULL,
	"due_on" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"voided_at" timestamp with time zone,
	"void_reason" "schedule_void_reason",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_rows_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "schedule_rows_position_unique" UNIQUE("subscription_id","version","position"),
	CONSTRAINT "schedule_rows_amount_positive" CHECK ("schedule_rows"."amount" > 0),
	CONSTRAINT "schedule_rows_currency_known" CHECK ("schedule_rows"."currency" in ('NGN', 'USD', 'GBP', 'EUR')),
	CONSTRAINT "schedule_rows_instalment_number" CHECK (("schedule_rows"."kind" = 'instalment') = ("schedule_rows"."instalment_number" is not null)),
	CONSTRAINT "schedule_rows_charge_link" CHECK (("schedule_rows"."kind" = 'charge') = ("schedule_rows"."subscription_charge_id" is not null)),
	CONSTRAINT "schedule_rows_void_pair" CHECK (("schedule_rows"."voided_at" is null) = ("schedule_rows"."void_reason" is null)),
	CONSTRAINT "schedule_rows_label_length" CHECK (char_length("schedule_rows"."label") between 1 and 60),
	CONSTRAINT "schedule_rows_version_positive" CHECK ("schedule_rows"."version" >= 1 and "schedule_rows"."position" >= 1)
);
--> statement-breakpoint
CREATE TABLE "project_letter_terms" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"body" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_letter_terms_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "project_letter_terms_org_project_unique" UNIQUE("organization_id","project_id"),
	CONSTRAINT "project_letter_terms_body_length" CHECK (char_length("project_letter_terms"."body") between 1 and 20000),
	CONSTRAINT "project_letter_terms_version_positive" CHECK ("project_letter_terms"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "reservations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"held_until" timestamp with time zone NOT NULL,
	"note" text,
	"status" "reservation_status" DEFAULT 'active' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"extended_at" timestamp with time zone,
	"extended_by_user_id" uuid,
	"extension_reason" text,
	"ended_at" timestamp with time zone,
	"ended_by_user_id" uuid,
	"released_reason" "reservation_release_reason",
	"subscription_id" uuid,
	"approval_request_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservations_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "reservations_held_after_created" CHECK ("reservations"."held_until" > "reservations"."created_at"),
	CONSTRAINT "reservations_converted_has_subscription" CHECK (("reservations"."status" = 'converted') = ("reservations"."subscription_id" is not null)),
	CONSTRAINT "reservations_ended_iff_not_active" CHECK (("reservations"."status" = 'active') = ("reservations"."ended_at" is null)),
	CONSTRAINT "reservations_released_reason" CHECK (("reservations"."status" = 'released') = ("reservations"."released_reason" is not null)),
	CONSTRAINT "reservations_extension_together" CHECK (num_nonnulls("reservations"."extended_at", "reservations"."extended_by_user_id", "reservations"."extension_reason") in (0, 3)),
	CONSTRAINT "reservations_note_length" CHECK ("reservations"."note" is null or char_length("reservations"."note") between 1 and 300),
	CONSTRAINT "reservations_reason_length" CHECK ("reservations"."extension_reason" is null or char_length("reservations"."extension_reason") between 3 and 300),
	CONSTRAINT "reservations_version_positive" CHECK ("reservations"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "sales_documents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"kind" "sales_document_kind" NOT NULL,
	"number" integer NOT NULL,
	"version" smallint NOT NULL,
	"snapshot" jsonb NOT NULL,
	"file_id" uuid,
	"void_file_id" uuid,
	"status" "sales_document_status" DEFAULT 'issued' NOT NULL,
	"issued_by_user_id" uuid NOT NULL,
	"voided_at" timestamp with time zone,
	"void_reason" "sales_document_void_reason",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_documents_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "sales_documents_version_unique" UNIQUE("subscription_id","kind","version"),
	CONSTRAINT "sales_documents_number_version_unique" UNIQUE("organization_id","kind","number","version"),
	CONSTRAINT "sales_documents_version_positive" CHECK ("sales_documents"."version" >= 1 and "sales_documents"."number" >= 1),
	CONSTRAINT "sales_documents_void_together" CHECK (("sales_documents"."status" = 'void') = ("sales_documents"."voided_at" is not null) and ("sales_documents"."voided_at" is null) = ("sales_documents"."void_reason" is null)),
	CONSTRAINT "sales_documents_void_file_only_void" CHECK ("sales_documents"."void_file_id" is null or "sales_documents"."status" = 'void')
);
--> statement-breakpoint
CREATE TABLE "subscription_charges" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"name" text NOT NULL,
	"basis" "price_charge_basis" NOT NULL,
	"percent" numeric(7, 4),
	"amount_ngn" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"due" "price_charge_due" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_charges_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "subscription_charges_position_unique" UNIQUE("subscription_id","position"),
	CONSTRAINT "subscription_charges_position_range" CHECK ("subscription_charges"."position" between 1 and 10),
	CONSTRAINT "subscription_charges_name_length" CHECK (char_length("subscription_charges"."name") between 1 and 60),
	CONSTRAINT "subscription_charges_positive" CHECK ("subscription_charges"."amount_ngn" > 0 and "subscription_charges"."amount" > 0),
	CONSTRAINT "subscription_charges_ngn_matches" CHECK ("subscription_charges"."currency" <> 'NGN' or "subscription_charges"."amount" = "subscription_charges"."amount_ngn"),
	CONSTRAINT "subscription_charges_percent" CHECK (("subscription_charges"."basis" = 'percent') = ("subscription_charges"."percent" is not null))
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"sales_agent_user_id" uuid NOT NULL,
	"subscribed_on" date NOT NULL,
	"status" "subscription_status" DEFAULT 'offered' NOT NULL,
	"offer_valid_until" date NOT NULL,
	"offer_first_until" date NOT NULL,
	"offer_extended_at" timestamp with time zone,
	"offer_extended_by_user_id" uuid,
	"offer_extension_reason" text,
	"price_list_id" uuid NOT NULL,
	"list_price" numeric(14, 2) NOT NULL,
	"discount_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"discount_percent_entered" numeric(5, 2),
	"discount_reason" "discount_reason",
	"discount_note" text,
	"discount_basis" "discount_basis" DEFAULT 'none' NOT NULL,
	"discount_approval_request_id" uuid,
	"plan_template_id" uuid NOT NULL,
	"plan_name" text NOT NULL,
	"plan_price_change_percent" numeric(5, 2) NOT NULL,
	"plan_price_change_amount" numeric(14, 2) NOT NULL,
	"deposit_min_percent" numeric(5, 2) NOT NULL,
	"plan_max_months" smallint NOT NULL,
	"deposit_amount" numeric(14, 2) NOT NULL,
	"months" smallint NOT NULL,
	"first_instalment_on" date,
	"contract_price_ngn" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"contract_price" numeric(14, 2) NOT NULL,
	"fx_rate" numeric(18, 6),
	"fx_rate_source" "fx_rate_source",
	"fx_rate_date" date,
	"activated_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"lapsed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "subscriptions_org_id_entity_unique" UNIQUE("organization_id","id","entity_id"),
	CONSTRAINT "subscriptions_org_id_currency_unique" UNIQUE("organization_id","id","currency"),
	CONSTRAINT "subscriptions_org_number_unique" UNIQUE("organization_id","number"),
	CONSTRAINT "subscriptions_number_positive" CHECK ("subscriptions"."number" >= 1),
	CONSTRAINT "subscriptions_list_price_positive" CHECK ("subscriptions"."list_price" > 0),
	CONSTRAINT "subscriptions_discount_range" CHECK ("subscriptions"."discount_amount" >= 0 and "subscriptions"."discount_amount" <= "subscriptions"."list_price"),
	CONSTRAINT "subscriptions_discount_percent_matches" CHECK ("subscriptions"."discount_percent_entered" is null or ("subscriptions"."discount_percent_entered" > 0 and "subscriptions"."discount_percent_entered" <= 100 and "subscriptions"."discount_amount" = round("subscriptions"."list_price" * "subscriptions"."discount_percent_entered" / 100, 0))),
	CONSTRAINT "subscriptions_plan_change_matches" CHECK ("subscriptions"."plan_price_change_amount" = round(("subscriptions"."list_price" - "subscriptions"."discount_amount") * "subscriptions"."plan_price_change_percent" / 100, 0)),
	CONSTRAINT "subscriptions_plan_change_range" CHECK ("subscriptions"."plan_price_change_percent" between -20 and 30),
	CONSTRAINT "subscriptions_contract_ngn_matches" CHECK ("subscriptions"."contract_price_ngn" = "subscriptions"."list_price" - "subscriptions"."discount_amount" + "subscriptions"."plan_price_change_amount" and "subscriptions"."contract_price_ngn" > 0),
	CONSTRAINT "subscriptions_currency_known" CHECK ("subscriptions"."currency" in ('NGN', 'USD', 'GBP', 'EUR')),
	CONSTRAINT "subscriptions_fx_together" CHECK (("subscriptions"."currency" = 'NGN') = ("subscriptions"."fx_rate" is null) and num_nonnulls("subscriptions"."fx_rate", "subscriptions"."fx_rate_source", "subscriptions"."fx_rate_date") in (0, 3) and ("subscriptions"."fx_rate" is null or "subscriptions"."fx_rate" > 0)),
	CONSTRAINT "subscriptions_contract_price_matches" CHECK ("subscriptions"."contract_price" > 0 and case when "subscriptions"."currency" = 'NGN' then "subscriptions"."contract_price" = "subscriptions"."contract_price_ngn" else ("subscriptions"."contract_price" - 0.005) * "subscriptions"."fx_rate" <= "subscriptions"."contract_price_ngn" and "subscriptions"."contract_price_ngn" < ("subscriptions"."contract_price" + 0.005) * "subscriptions"."fx_rate" end),
	CONSTRAINT "subscriptions_deposit_range" CHECK ("subscriptions"."deposit_amount" > 0 and "subscriptions"."deposit_amount" <= "subscriptions"."contract_price" and "subscriptions"."deposit_amount" >= round("subscriptions"."contract_price" * "subscriptions"."deposit_min_percent" / 100, 2)),
	CONSTRAINT "subscriptions_months_range" CHECK ("subscriptions"."months" between 0 and 120 and "subscriptions"."months" <= "subscriptions"."plan_max_months" and "subscriptions"."plan_max_months" between 0 and 120),
	CONSTRAINT "subscriptions_outright" CHECK (("subscriptions"."months" = 0) = ("subscriptions"."deposit_amount" = "subscriptions"."contract_price") and ("subscriptions"."months" = 0) = ("subscriptions"."first_instalment_on" is null)),
	CONSTRAINT "subscriptions_first_after_offer" CHECK ("subscriptions"."first_instalment_on" is null or "subscriptions"."first_instalment_on" > "subscriptions"."offer_valid_until"),
	CONSTRAINT "subscriptions_discount_basis" CHECK (("subscriptions"."discount_basis" = 'none') = ("subscriptions"."discount_amount" = 0) and ("subscriptions"."discount_reason" is not null) = ("subscriptions"."discount_amount" > 0) and ("subscriptions"."discount_basis" = 'approved') = ("subscriptions"."discount_approval_request_id" is not null)),
	CONSTRAINT "subscriptions_discount_note" CHECK (("subscriptions"."discount_reason" is distinct from 'other' or "subscriptions"."discount_note" is not null) and ("subscriptions"."discount_note" is null or char_length("subscriptions"."discount_note") between 1 and 300)),
	CONSTRAINT "subscriptions_status_dates" CHECK (("subscriptions"."status" in ('active', 'completed', 'defaulted')) <= ("subscriptions"."activated_at" is not null) and ("subscriptions"."status" in ('offered', 'lapsed')) <= ("subscriptions"."activated_at" is null) and ("subscriptions"."status" = 'completed') = ("subscriptions"."completed_at" is not null) and ("subscriptions"."status" = 'lapsed') = ("subscriptions"."lapsed_at" is not null)),
	CONSTRAINT "subscriptions_offer_dates" CHECK ("subscriptions"."offer_valid_until" >= "subscriptions"."subscribed_on" and "subscriptions"."offer_first_until" >= "subscriptions"."subscribed_on" and "subscriptions"."offer_valid_until" >= "subscriptions"."offer_first_until"),
	CONSTRAINT "subscriptions_extension_together" CHECK (num_nonnulls("subscriptions"."offer_extended_at", "subscriptions"."offer_extended_by_user_id", "subscriptions"."offer_extension_reason") in (0, 3) and ("subscriptions"."offer_extension_reason" is null or char_length("subscriptions"."offer_extension_reason") between 3 and 300)),
	CONSTRAINT "subscriptions_plan_name_length" CHECK (char_length("subscriptions"."plan_name") between 1 and 40),
	CONSTRAINT "subscriptions_version_positive" CHECK ("subscriptions"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "sales_settings" ADD COLUMN "hold_hours" smallint DEFAULT 72 NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD COLUMN "offer_days" smallint DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_rows" ADD CONSTRAINT "schedule_rows_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_rows" ADD CONSTRAINT "schedule_rows_subscription_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_rows" ADD CONSTRAINT "schedule_rows_charge_fk" FOREIGN KEY ("organization_id","subscription_charge_id") REFERENCES "public"."subscription_charges"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_letter_terms" ADD CONSTRAINT "project_letter_terms_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_letter_terms" ADD CONSTRAINT "project_letter_terms_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_letter_terms" ADD CONSTRAINT "project_letter_terms_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."projects"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_extended_by_user_id_users_id_fk" FOREIGN KEY ("extended_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_ended_by_user_id_users_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_unit_fk" FOREIGN KEY ("organization_id","project_id","unit_id") REFERENCES "public"."units"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_buyer_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."buyer_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_subscription_fk" FOREIGN KEY ("organization_id","subscription_id") REFERENCES "public"."subscriptions"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_approval_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_issued_by_user_id_users_id_fk" FOREIGN KEY ("issued_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_subscription_fk" FOREIGN KEY ("organization_id","subscription_id") REFERENCES "public"."subscriptions"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_file_fk" FOREIGN KEY ("organization_id","file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_documents" ADD CONSTRAINT "sales_documents_void_file_fk" FOREIGN KEY ("organization_id","void_file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_charges" ADD CONSTRAINT "subscription_charges_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_charges" ADD CONSTRAINT "subscription_charges_subscription_fk" FOREIGN KEY ("organization_id","subscription_id","currency") REFERENCES "public"."subscriptions"("organization_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_sales_agent_user_id_users_id_fk" FOREIGN KEY ("sales_agent_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_offer_extended_by_user_id_users_id_fk" FOREIGN KEY ("offer_extended_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_project_fk" FOREIGN KEY ("organization_id","project_id","entity_id") REFERENCES "public"."projects"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_unit_fk" FOREIGN KEY ("organization_id","project_id","unit_id") REFERENCES "public"."units"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_buyer_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."buyer_profiles"("organization_id","contact_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_price_list_fk" FOREIGN KEY ("organization_id","project_id","price_list_id") REFERENCES "public"."price_lists"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_template_fk" FOREIGN KEY ("organization_id","plan_template_id") REFERENCES "public"."payment_plan_templates"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_discount_request_fk" FOREIGN KEY ("organization_id","discount_approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_rows_one_deposit" ON "schedule_rows" USING btree ("subscription_id","version") WHERE "schedule_rows"."kind" = 'deposit';--> statement-breakpoint
CREATE INDEX "schedule_rows_live_idx" ON "schedule_rows" USING btree ("organization_id","subscription_id") WHERE "schedule_rows"."voided_at" is null;--> statement-breakpoint
CREATE INDEX "schedule_rows_due_idx" ON "schedule_rows" USING btree ("organization_id","entity_id","due_on") WHERE "schedule_rows"."voided_at" is null;--> statement-breakpoint
CREATE INDEX "schedule_rows_charge_idx" ON "schedule_rows" USING btree ("subscription_charge_id");--> statement-breakpoint
CREATE INDEX "project_letter_terms_updated_by_idx" ON "project_letter_terms" USING btree ("updated_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reservations_one_active_per_unit" ON "reservations" USING btree ("unit_id") WHERE "reservations"."status" = 'active';--> statement-breakpoint
CREATE INDEX "reservations_active_until_idx" ON "reservations" USING btree ("organization_id","status","held_until") WHERE "reservations"."status" = 'active';--> statement-breakpoint
CREATE INDEX "reservations_org_contact_idx" ON "reservations" USING btree ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX "reservations_org_unit_idx" ON "reservations" USING btree ("organization_id","unit_id");--> statement-breakpoint
CREATE INDEX "reservations_approval_request_idx" ON "reservations" USING btree ("organization_id","approval_request_id") WHERE "reservations"."approval_request_id" is not null;--> statement-breakpoint
CREATE INDEX "reservations_subscription_idx" ON "reservations" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "reservations_created_by_idx" ON "reservations" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "reservations_extended_by_idx" ON "reservations" USING btree ("extended_by_user_id");--> statement-breakpoint
CREATE INDEX "reservations_ended_by_idx" ON "reservations" USING btree ("ended_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_documents_one_issued" ON "sales_documents" USING btree ("subscription_id","kind") WHERE "sales_documents"."status" = 'issued';--> statement-breakpoint
CREATE INDEX "sales_documents_org_subscription_idx" ON "sales_documents" USING btree ("organization_id","subscription_id");--> statement-breakpoint
CREATE INDEX "sales_documents_file_idx" ON "sales_documents" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "sales_documents_void_file_idx" ON "sales_documents" USING btree ("void_file_id");--> statement-breakpoint
CREATE INDEX "sales_documents_issued_by_idx" ON "sales_documents" USING btree ("issued_by_user_id");--> statement-breakpoint
CREATE INDEX "subscription_charges_org_subscription_idx" ON "subscription_charges" USING btree ("organization_id","subscription_id");--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_one_open_per_unit" ON "subscriptions" USING btree ("unit_id") WHERE "subscriptions"."status" in ('offered', 'active', 'completed');--> statement-breakpoint
CREATE INDEX "subscriptions_org_entity_status_idx" ON "subscriptions" USING btree ("organization_id","entity_id","status","subscribed_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "subscriptions_org_project_status_idx" ON "subscriptions" USING btree ("organization_id","project_id","status");--> statement-breakpoint
CREATE INDEX "subscriptions_org_contact_idx" ON "subscriptions" USING btree ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX "subscriptions_offered_until_idx" ON "subscriptions" USING btree ("organization_id","status","offer_valid_until") WHERE "subscriptions"."status" = 'offered';--> statement-breakpoint
CREATE INDEX "subscriptions_org_agent_idx" ON "subscriptions" USING btree ("organization_id","sales_agent_user_id");--> statement-breakpoint
CREATE INDEX "subscriptions_org_unit_idx" ON "subscriptions" USING btree ("organization_id","unit_id");--> statement-breakpoint
CREATE INDEX "subscriptions_price_list_idx" ON "subscriptions" USING btree ("price_list_id");--> statement-breakpoint
CREATE INDEX "subscriptions_plan_template_idx" ON "subscriptions" USING btree ("plan_template_id");--> statement-breakpoint
CREATE INDEX "subscriptions_discount_request_idx" ON "subscriptions" USING btree ("discount_approval_request_id");--> statement-breakpoint
CREATE INDEX "subscriptions_extended_by_idx" ON "subscriptions" USING btree ("offer_extended_by_user_id");--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_hold_range" CHECK ("sales_settings"."hold_hours" between 1 and 336);--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_offer_range" CHECK ("sales_settings"."offer_days" between 1 and 30);