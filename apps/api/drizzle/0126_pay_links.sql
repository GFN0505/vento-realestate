CREATE TYPE "public"."checkout_status" AS ENUM('open', 'paid', 'expired', 'failed');--> statement-breakpoint
CREATE TABLE "payment_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"token_ciphertext" "bytea" NOT NULL,
	"token_key_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_links_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "payment_links_org_id_sale_unique" UNIQUE("organization_id","id","subscription_id"),
	CONSTRAINT "payment_links_sale_unique" UNIQUE("organization_id","subscription_id"),
	CONSTRAINT "payment_links_hash_length" CHECK (octet_length("payment_links"."token_hash") = 32)
);
--> statement-breakpoint
CREATE TABLE "paystack_checkouts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"account_ref" uuid NOT NULL,
	"mode" "paystack_mode" NOT NULL,
	"reference" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"status" "checkout_status" DEFAULT 'open' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_check_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"provider_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paystack_checkouts_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "paystack_checkouts_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "paystack_checkouts_reference_unique" UNIQUE("organization_id","entity_id","account_ref","mode","reference"),
	CONSTRAINT "paystack_checkouts_currency" CHECK ("paystack_checkouts"."currency" = 'NGN'),
	CONSTRAINT "paystack_checkouts_amount_minimum" CHECK ("paystack_checkouts"."amount" >= 100),
	CONSTRAINT "paystack_checkouts_attempts" CHECK ("paystack_checkouts"."attempts" between 0 and 10),
	CONSTRAINT "paystack_checkouts_reference_ours" CHECK ("paystack_checkouts"."reference" = 'vnt-' || "paystack_checkouts"."id"::text),
	CONSTRAINT "paystack_checkouts_message_length" CHECK ("paystack_checkouts"."provider_message" is null or char_length("paystack_checkouts"."provider_message") <= 200),
	CONSTRAINT "paystack_checkouts_open_due" CHECK (("paystack_checkouts"."status" = 'open') = ("paystack_checkouts"."next_check_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "virtual_accounts" ADD COLUMN "requeried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_sale_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_key_fk" FOREIGN KEY ("organization_id","token_key_id") REFERENCES "public"."organization_data_keys"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_checkouts" ADD CONSTRAINT "paystack_checkouts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_checkouts" ADD CONSTRAINT "paystack_checkouts_link_fk" FOREIGN KEY ("organization_id","link_id","subscription_id") REFERENCES "public"."payment_links"("organization_id","id","subscription_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_checkouts" ADD CONSTRAINT "paystack_checkouts_sale_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_checkouts" ADD CONSTRAINT "paystack_checkouts_connection_fk" FOREIGN KEY ("organization_id","entity_id","connection_id","account_ref","mode") REFERENCES "public"."paystack_connections"("organization_id","entity_id","id","account_ref","mode") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_links_token_hash_unique" ON "payment_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "payment_links_key_idx" ON "payment_links" USING btree ("token_key_id");--> statement-breakpoint
CREATE INDEX "paystack_checkouts_due_idx" ON "paystack_checkouts" USING btree ("next_check_at") WHERE "paystack_checkouts"."status" = 'open';--> statement-breakpoint
CREATE INDEX "paystack_checkouts_sale_idx" ON "paystack_checkouts" USING btree ("organization_id","subscription_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "paystack_checkouts_link_idx" ON "paystack_checkouts" USING btree ("organization_id","link_id");--> statement-breakpoint
CREATE INDEX "paystack_checkouts_connection_idx" ON "paystack_checkouts" USING btree ("organization_id","connection_id");--> statement-breakpoint
ALTER TABLE "paystack_transactions" ADD CONSTRAINT "paystack_transactions_checkout_fk" FOREIGN KEY ("organization_id","entity_id","checkout_id") REFERENCES "public"."paystack_checkouts"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;