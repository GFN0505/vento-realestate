CREATE TYPE "public"."reminder_channel" AS ENUM('email');--> statement-breakpoint
CREATE TYPE "public"."reminder_kind" AS ENUM('automatic', 'manual');--> statement-breakpoint
CREATE TYPE "public"."reminder_stage" AS ENUM('before_3', 'due_day', 'after_7', 'after_30');--> statement-breakpoint
CREATE TYPE "public"."reminder_status" AS ENUM('sending', 'sent', 'failed', 'unknown');--> statement-breakpoint
CREATE TABLE "payment_reminder_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"request_key" uuid NOT NULL,
	"subscription_ids" uuid[] NOT NULL,
	"reminder_ids" uuid[] NOT NULL,
	"skipped" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_reminder_requests_key_unique" UNIQUE("organization_id","user_id","request_key")
);
--> statement-breakpoint
CREATE TABLE "payment_reminder_rows" (
	"organization_id" uuid NOT NULL,
	"reminder_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"schedule_row_id" uuid NOT NULL,
	"stage" "reminder_stage" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_reminder_rows_pk" PRIMARY KEY("reminder_id","schedule_row_id")
);
--> statement-breakpoint
CREATE TABLE "payment_reminders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"kind" "reminder_kind" NOT NULL,
	"channel" "reminder_channel" DEFAULT 'email' NOT NULL,
	"sent_on" date NOT NULL,
	"status" "reminder_status" DEFAULT 'sending' NOT NULL,
	"attempts" smallint DEFAULT 1 NOT NULL,
	"failure" text,
	"sent_by_user_id" uuid,
	"facts" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_reminders_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "payment_reminders_org_id_subscription_unique" UNIQUE("organization_id","id","subscription_id"),
	CONSTRAINT "payment_reminders_manual_has_sender" CHECK (("payment_reminders"."kind" = 'manual') = ("payment_reminders"."sent_by_user_id" is not null)),
	CONSTRAINT "payment_reminders_attempts" CHECK ("payment_reminders"."attempts" between 1 and 3),
	CONSTRAINT "payment_reminders_failure_kind" CHECK ((status = 'failed') = (failure is not null) and (failure is null or failure in ('inactive', 'rejected', 'transient', 'config', 'skipped')))
);
--> statement-breakpoint
CREATE TABLE "payment_settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"reminders_on" boolean DEFAULT false NOT NULL,
	"reminders_changed_by_user_id" uuid,
	"reminders_changed_at" timestamp with time zone,
	"reminder_aml_pause_days" smallint DEFAULT 90 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_settings_aml_pause_days" CHECK ("payment_settings"."reminder_aml_pause_days" between 0 and 3650),
	CONSTRAINT "payment_settings_changed_together" CHECK (("payment_settings"."reminders_changed_by_user_id" is null) = ("payment_settings"."reminders_changed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "payment_reminder_requests" ADD CONSTRAINT "payment_reminder_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reminder_requests" ADD CONSTRAINT "payment_reminder_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reminder_rows" ADD CONSTRAINT "payment_reminder_rows_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reminder_rows" ADD CONSTRAINT "payment_reminder_rows_reminder_fk" FOREIGN KEY ("organization_id","reminder_id","subscription_id") REFERENCES "public"."payment_reminders"("organization_id","id","subscription_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reminder_rows" ADD CONSTRAINT "payment_reminder_rows_row_fk" FOREIGN KEY ("organization_id","schedule_row_id","subscription_id") REFERENCES "public"."schedule_rows"("organization_id","id","subscription_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_sent_by_user_id_users_id_fk" FOREIGN KEY ("sent_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_subscription_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_contact_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."contacts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_settings" ADD CONSTRAINT "payment_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_settings" ADD CONSTRAINT "payment_settings_reminders_changed_by_user_id_users_id_fk" FOREIGN KEY ("reminders_changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_reminder_requests_user_idx" ON "payment_reminder_requests" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_reminder_rows_once" ON "payment_reminder_rows" USING btree ("schedule_row_id","stage");--> statement-breakpoint
CREATE INDEX "payment_reminder_rows_org_reminder_idx" ON "payment_reminder_rows" USING btree ("organization_id","reminder_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_reminders_one_a_day" ON "payment_reminders" USING btree ("subscription_id","sent_on");--> statement-breakpoint
CREATE INDEX "payment_reminders_org_subscription_idx" ON "payment_reminders" USING btree ("organization_id","subscription_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "payment_reminders_org_contact_idx" ON "payment_reminders" USING btree ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX "payment_reminders_open_idx" ON "payment_reminders" USING btree ("status","updated_at") WHERE "payment_reminders"."status" in ('sending', 'failed');--> statement-breakpoint
CREATE INDEX "payment_reminders_sent_by_idx" ON "payment_reminders" USING btree ("sent_by_user_id");--> statement-breakpoint
CREATE INDEX "payment_settings_changed_by_idx" ON "payment_settings" USING btree ("reminders_changed_by_user_id");