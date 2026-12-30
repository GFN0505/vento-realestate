CREATE TYPE "public"."virtual_account_failure" AS ENUM('missing_email', 'missing_phone', 'name_incomplete', 'shared_customer', 'provider_refused', 'provider_error', 'account_limit');--> statement-breakpoint
CREATE TYPE "public"."virtual_account_status" AS ENUM('pending', 'active', 'failed', 'retired');--> statement-breakpoint
CREATE TABLE "virtual_account_runners" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"runner_token" uuid,
	"runner_until" timestamp with time zone,
	"paused_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "virtual_account_runners_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "virtual_account_runners_connection_unique" UNIQUE("organization_id","connection_id"),
	CONSTRAINT "virtual_account_runners_lease_pair" CHECK (("virtual_account_runners"."runner_token" is null) = ("virtual_account_runners"."runner_until" is null))
);
--> statement-breakpoint
CREATE TABLE "virtual_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"status" "virtual_account_status" DEFAULT 'pending' NOT NULL,
	"paystack_customer_code" text,
	"paystack_customer_id" text,
	"paystack_account_id" text,
	"bank_name" text,
	"bank_slug" text,
	"account_name" text,
	"account_number" text,
	"failure" "virtual_account_failure",
	"provider_message" text,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"throttles" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"assigned_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"retired_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "virtual_accounts_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "virtual_accounts_active_fields" CHECK ("virtual_accounts"."status" <> 'active' or ("virtual_accounts"."account_number" ~ '^[0-9]{10}$'
        and "virtual_accounts"."bank_name" is not null and "virtual_accounts"."account_name" is not null
        and "virtual_accounts"."paystack_account_id" is not null and "virtual_accounts"."assigned_at" is not null)),
	CONSTRAINT "virtual_accounts_failed_fields" CHECK ("virtual_accounts"."status" <> 'failed' or "virtual_accounts"."failure" is not null),
	CONSTRAINT "virtual_accounts_retired_fields" CHECK ("virtual_accounts"."status" <> 'retired' or ("virtual_accounts"."retired_at" is not null
        and "virtual_accounts"."retired_reason" in ('account_changed', 'no_open_sale'))),
	CONSTRAINT "virtual_accounts_attempts" CHECK ("virtual_accounts"."attempts" between 0 and 8),
	CONSTRAINT "virtual_accounts_throttles" CHECK ("virtual_accounts"."throttles" between 0 and 100),
	CONSTRAINT "virtual_accounts_message_length" CHECK ("virtual_accounts"."provider_message" is null or char_length("virtual_accounts"."provider_message") <= 200),
	CONSTRAINT "virtual_accounts_lease_pair" CHECK (("virtual_accounts"."lease_token" is null) = ("virtual_accounts"."lease_until" is null))
);
--> statement-breakpoint
ALTER TABLE "virtual_account_runners" ADD CONSTRAINT "virtual_account_runners_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "virtual_account_runners" ADD CONSTRAINT "virtual_account_runners_connection_fk" FOREIGN KEY ("organization_id","entity_id","connection_id") REFERENCES "public"."paystack_connections"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "virtual_accounts" ADD CONSTRAINT "virtual_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "virtual_accounts" ADD CONSTRAINT "virtual_accounts_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "virtual_accounts" ADD CONSTRAINT "virtual_accounts_contact_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."contacts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "virtual_accounts" ADD CONSTRAINT "virtual_accounts_connection_fk" FOREIGN KEY ("organization_id","entity_id","connection_id") REFERENCES "public"."paystack_connections"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "virtual_account_runners_entity_idx" ON "virtual_account_runners" USING btree ("organization_id","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "virtual_accounts_current_unique" ON "virtual_accounts" USING btree ("organization_id","entity_id","contact_id") WHERE "virtual_accounts"."status" in ('pending', 'active', 'failed');--> statement-breakpoint
CREATE UNIQUE INDEX "virtual_accounts_number_unique" ON "virtual_accounts" USING btree ("organization_id","entity_id","account_number") WHERE "virtual_accounts"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "virtual_accounts_customer_unique" ON "virtual_accounts" USING btree ("organization_id","entity_id","paystack_customer_code") WHERE "virtual_accounts"."status" <> 'retired' and "virtual_accounts"."paystack_customer_code" is not null;--> statement-breakpoint
CREATE INDEX "virtual_accounts_due_idx" ON "virtual_accounts" USING btree ("organization_id","entity_id","next_attempt_at") WHERE "virtual_accounts"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "virtual_accounts_status_idx" ON "virtual_accounts" USING btree ("organization_id","entity_id","status");--> statement-breakpoint
CREATE INDEX "virtual_accounts_contact_idx" ON "virtual_accounts" USING btree ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX "virtual_accounts_connection_idx" ON "virtual_accounts" USING btree ("organization_id","connection_id");