CREATE TYPE "public"."paystack_connection_status" AS ENUM('pending', 'live', 'replaced', 'disconnected', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."paystack_flag" AS ENUM('key_rejected', 'refusing');--> statement-breakpoint
CREATE TYPE "public"."paystack_mode" AS ENUM('test', 'live');--> statement-breakpoint
CREATE TYPE "public"."provider" AS ENUM('paystack');--> statement-breakpoint
CREATE TYPE "public"."provider_event_status" AS ENUM('received', 'verified', 'queued', 'failed');--> statement-breakpoint
CREATE TABLE "paystack_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"status" "paystack_connection_status" DEFAULT 'pending' NOT NULL,
	"mode" "paystack_mode" NOT NULL,
	"secret_key_ciphertext" "bytea",
	"secret_key_key_id" uuid,
	"secret_key_last4" char(4) NOT NULL,
	"secret_key_hash" "bytea",
	"settlement_account_id" uuid NOT NULL,
	"settlement_currency" char(3) DEFAULT 'NGN' NOT NULL,
	"gateway_account_id" uuid,
	"gateway_kind" "collection_account_kind" DEFAULT 'gateway' NOT NULL,
	"account_ref" uuid NOT NULL,
	"dva_status" text NOT NULL,
	"dva_bank_slug" text,
	"dva_bank_name" text,
	"dva_unavailable_message" text,
	"same_account" boolean,
	"buyers_expected" integer NOT NULL,
	"flag" "paystack_flag",
	"flag_message" text,
	"flagged_at" timestamp with time zone,
	"approval_request_id" uuid,
	"requested_by_user_id" uuid,
	"requested_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"ended_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"prepared_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paystack_connections_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "paystack_connections_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "paystack_connections_event_key_unique" UNIQUE("organization_id","entity_id","id","account_ref","mode"),
	CONSTRAINT "paystack_connections_settlement_ngn" CHECK ("paystack_connections"."settlement_currency" = 'NGN'),
	CONSTRAINT "paystack_connections_gateway_kind" CHECK ("paystack_connections"."gateway_kind" = 'gateway'),
	CONSTRAINT "paystack_connections_last4" CHECK ("paystack_connections"."secret_key_last4" ~ '^[A-Za-z0-9]{4}$'),
	CONSTRAINT "paystack_connections_sealed_key" CHECK (("paystack_connections"."secret_key_ciphertext" is null) = ("paystack_connections"."secret_key_key_id" is null)
        and ("paystack_connections"."secret_key_ciphertext" is null) = ("paystack_connections"."secret_key_hash" is null)
        and ("paystack_connections"."secret_key_ciphertext" is null) = ("paystack_connections"."status" = 'cancelled')),
	CONSTRAINT "paystack_connections_live_fields" CHECK (("paystack_connections"."status" <> 'live' or ("paystack_connections"."gateway_account_id" is not null and "paystack_connections"."approved_at" is not null))
        and ("paystack_connections"."status" not in ('replaced', 'disconnected') or "paystack_connections"."ended_at" is not null)),
	CONSTRAINT "paystack_connections_dva" CHECK ("paystack_connections"."dva_status" in ('available', 'unavailable')
        and ("paystack_connections"."dva_status" <> 'available' or "paystack_connections"."dva_bank_slug" is not null)
        and ("paystack_connections"."dva_unavailable_message" is null or char_length("paystack_connections"."dva_unavailable_message") <= 200)),
	CONSTRAINT "paystack_connections_flag_pair" CHECK (("paystack_connections"."flag" is null) = ("paystack_connections"."flagged_at" is null)
        and ("paystack_connections"."flag_message" is null or char_length("paystack_connections"."flag_message") <= 200)),
	CONSTRAINT "paystack_connections_buyers_expected" CHECK ("paystack_connections"."buyers_expected" >= 0),
	CONSTRAINT "paystack_connections_version_positive" CHECK ("paystack_connections"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "provider_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider" "provider" NOT NULL,
	"event" text NOT NULL,
	"reference" text NOT NULL,
	"account_ref" uuid NOT NULL,
	"mode" "paystack_mode" NOT NULL,
	"payload" jsonb NOT NULL,
	"personal_data_scrubbed_at" timestamp with time zone,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "provider_event_status" DEFAULT 'received' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"processed_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_events_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "provider_events_reference_unique" UNIQUE("organization_id","entity_id","provider","account_ref","mode","event","reference"),
	CONSTRAINT "provider_events_event_length" CHECK (char_length("provider_events"."event") between 1 and 80),
	CONSTRAINT "provider_events_reference_length" CHECK (char_length("provider_events"."reference") between 1 and 200),
	CONSTRAINT "provider_events_attempts" CHECK ("provider_events"."attempts" between 0 and 20),
	CONSTRAINT "provider_events_error_length" CHECK ("provider_events"."error" is null or char_length("provider_events"."error") <= 500)
);
--> statement-breakpoint
ALTER TABLE "paystack_connections" ADD CONSTRAINT "paystack_connections_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_connections" ADD CONSTRAINT "paystack_connections_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_connections" ADD CONSTRAINT "paystack_connections_ended_by_user_id_users_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_connections" ADD CONSTRAINT "paystack_connections_prepared_by_user_id_users_id_fk" FOREIGN KEY ("prepared_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_connections" ADD CONSTRAINT "paystack_connections_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_connections" ADD CONSTRAINT "paystack_connections_settlement_fk" FOREIGN KEY ("organization_id","entity_id","settlement_account_id","settlement_currency") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_connections" ADD CONSTRAINT "paystack_connections_gateway_fk" FOREIGN KEY ("organization_id","entity_id","gateway_account_id","gateway_kind") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","kind") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_connections" ADD CONSTRAINT "paystack_connections_key_fk" FOREIGN KEY ("organization_id","secret_key_key_id") REFERENCES "public"."organization_data_keys"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_connections" ADD CONSTRAINT "paystack_connections_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_events" ADD CONSTRAINT "provider_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_events" ADD CONSTRAINT "provider_events_connection_fk" FOREIGN KEY ("organization_id","entity_id","connection_id","account_ref","mode") REFERENCES "public"."paystack_connections"("organization_id","entity_id","id","account_ref","mode") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "paystack_connections_live_unique" ON "paystack_connections" USING btree ("organization_id","entity_id") WHERE "paystack_connections"."status" = 'live';--> statement-breakpoint
CREATE UNIQUE INDEX "paystack_connections_pending_unique" ON "paystack_connections" USING btree ("organization_id","entity_id") WHERE "paystack_connections"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "paystack_connections_key_unique" ON "paystack_connections" USING btree ("organization_id","secret_key_hash") WHERE "paystack_connections"."status" in ('pending', 'live');--> statement-breakpoint
CREATE UNIQUE INDEX "paystack_connections_gateway_live_unique" ON "paystack_connections" USING btree ("gateway_account_id") WHERE "paystack_connections"."status" = 'live';--> statement-breakpoint
CREATE INDEX "paystack_connections_lineage_idx" ON "paystack_connections" USING btree ("account_ref","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "paystack_connections_latest_idx" ON "paystack_connections" USING btree ("organization_id","entity_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "paystack_connections_unsent_idx" ON "paystack_connections" USING btree ("created_at") WHERE "paystack_connections"."status" = 'pending' and "paystack_connections"."approval_request_id" is null;--> statement-breakpoint
CREATE INDEX "paystack_connections_settlement_idx" ON "paystack_connections" USING btree ("organization_id","settlement_account_id");--> statement-breakpoint
CREATE INDEX "paystack_connections_gateway_idx" ON "paystack_connections" USING btree ("organization_id","gateway_account_id");--> statement-breakpoint
CREATE INDEX "paystack_connections_key_id_idx" ON "paystack_connections" USING btree ("organization_id","secret_key_key_id");--> statement-breakpoint
CREATE INDEX "paystack_connections_request_idx" ON "paystack_connections" USING btree ("organization_id","approval_request_id");--> statement-breakpoint
CREATE INDEX "paystack_connections_requested_by_idx" ON "paystack_connections" USING btree ("requested_by_user_id");--> statement-breakpoint
CREATE INDEX "paystack_connections_ended_by_idx" ON "paystack_connections" USING btree ("ended_by_user_id");--> statement-breakpoint
CREATE INDEX "paystack_connections_prepared_by_idx" ON "paystack_connections" USING btree ("prepared_by_user_id");--> statement-breakpoint
CREATE INDEX "provider_events_due_idx" ON "provider_events" USING btree ("next_attempt_at") WHERE "provider_events"."status" in ('received', 'failed');--> statement-breakpoint
CREATE INDEX "provider_events_last_idx" ON "provider_events" USING btree ("organization_id","connection_id","received_at" DESC NULLS LAST);