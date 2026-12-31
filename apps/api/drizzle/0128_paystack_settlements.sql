CREATE TYPE "public"."paystack_settlement_check" AS ENUM('agrees', 'differs', 'deducted', 'unknown', 'not_naira');--> statement-breakpoint
ALTER TYPE "public"."ledger_event" ADD VALUE 'fee';--> statement-breakpoint
ALTER TYPE "public"."ledger_event" ADD VALUE 'settled';--> statement-breakpoint
ALTER TYPE "public"."ledger_source" ADD VALUE 'paystack_transaction';--> statement-breakpoint
ALTER TYPE "public"."ledger_source" ADD VALUE 'paystack_settlement';--> statement-breakpoint
CREATE TABLE "paystack_settlement_pulls" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"account_ref" uuid NOT NULL,
	"mode" "paystack_mode" NOT NULL,
	"last_tried_at" timestamp with time zone,
	"last_ok_at" timestamp with time zone,
	"failures" smallint DEFAULT 0 NOT NULL,
	"last_error" text,
	"lease_until" timestamp with time zone,
	"lease_token" uuid,
	"next_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paystack_settlement_pulls_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "paystack_settlement_pulls_lineage_unique" UNIQUE("organization_id","entity_id","account_ref","mode"),
	CONSTRAINT "paystack_settlement_pulls_failures" CHECK ("paystack_settlement_pulls"."failures" >= 0),
	CONSTRAINT "paystack_settlement_pulls_error_length" CHECK ("paystack_settlement_pulls"."last_error" is null or char_length("paystack_settlement_pulls"."last_error") <= 200)
);
--> statement-breakpoint
CREATE TABLE "paystack_settlement_references" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"settlement_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"fees" numeric(14, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paystack_settlement_references_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "paystack_settlement_references_unique" UNIQUE("organization_id","settlement_id","reference"),
	CONSTRAINT "paystack_settlement_references_length" CHECK (char_length("paystack_settlement_references"."reference") between 1 and 200),
	CONSTRAINT "paystack_settlement_references_fees" CHECK ("paystack_settlement_references"."fees" is null or "paystack_settlement_references"."fees" >= 0)
);
--> statement-breakpoint
CREATE TABLE "paystack_settlements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"account_ref" uuid NOT NULL,
	"mode" "paystack_mode" NOT NULL,
	"paystack_id" text NOT NULL,
	"currency" char(3) NOT NULL,
	"total_processed" numeric(14, 2) NOT NULL,
	"total_fees" numeric(14, 2) NOT NULL,
	"total_amount" numeric(14, 2) NOT NULL,
	"effective_amount" numeric(14, 2) NOT NULL,
	"deductions" numeric(14, 2),
	"settled_on" date NOT NULL,
	"bank_account_id" uuid NOT NULL,
	"bank_kind" "collection_account_kind" DEFAULT 'bank' NOT NULL,
	"gateway_account_id" uuid NOT NULL,
	"gateway_kind" "collection_account_kind" DEFAULT 'gateway' NOT NULL,
	"payments" integer NOT NULL,
	"expected" numeric(14, 2) NOT NULL,
	"difference" numeric(14, 2) DEFAULT '0' NOT NULL,
	"check" "paystack_settlement_check" NOT NULL,
	"unknown_references" text[] DEFAULT '{}'::text[] NOT NULL,
	"explained_note" text,
	"explained_by_user_id" uuid,
	"explained_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paystack_settlements_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "paystack_settlements_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "paystack_settlements_paystack_unique" UNIQUE("organization_id","entity_id","account_ref","mode","paystack_id"),
	CONSTRAINT "paystack_settlements_amounts" CHECK ("paystack_settlements"."total_processed" >= 0 and "paystack_settlements"."total_fees" >= 0 and "paystack_settlements"."total_amount" >= 0
        and "paystack_settlements"."effective_amount" >= 0 and "paystack_settlements"."expected" >= 0
        and ("paystack_settlements"."deductions" is null or "paystack_settlements"."deductions" >= 0)),
	CONSTRAINT "paystack_settlements_payments" CHECK ("paystack_settlements"."payments" >= 0),
	CONSTRAINT "paystack_settlements_bank_kind" CHECK ("paystack_settlements"."bank_kind" = 'bank'),
	CONSTRAINT "paystack_settlements_gateway_kind" CHECK ("paystack_settlements"."gateway_kind" = 'gateway'),
	CONSTRAINT "paystack_settlements_currency" CHECK ("paystack_settlements"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "paystack_settlements_paystack_id_length" CHECK (char_length("paystack_settlements"."paystack_id") between 1 and 40),
	CONSTRAINT "paystack_settlements_agrees" CHECK ("paystack_settlements"."check" <> 'agrees' or ("paystack_settlements"."difference" = 0 and cardinality("paystack_settlements"."unknown_references") = 0)),
	CONSTRAINT "paystack_settlements_unknown_kept" CHECK (cardinality("paystack_settlements"."unknown_references") <= 20),
	CONSTRAINT "paystack_settlements_explained" CHECK ((("paystack_settlements"."explained_note" is null) = ("paystack_settlements"."explained_by_user_id" is null)
          and ("paystack_settlements"."explained_note" is null) = ("paystack_settlements"."explained_at" is null))
        and ("paystack_settlements"."explained_note" is null or ("paystack_settlements"."check" <> 'agrees'
          and char_length("paystack_settlements"."explained_note") between 5 and 500)))
);
--> statement-breakpoint
ALTER TABLE "paystack_transactions" ADD COLUMN "settlement_id" uuid;--> statement-breakpoint
ALTER TABLE "paystack_settlement_pulls" ADD CONSTRAINT "paystack_settlement_pulls_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_settlement_pulls" ADD CONSTRAINT "paystack_settlement_pulls_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_settlement_references" ADD CONSTRAINT "paystack_settlement_references_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_settlement_references" ADD CONSTRAINT "paystack_settlement_references_settlement_fk" FOREIGN KEY ("organization_id","entity_id","settlement_id") REFERENCES "public"."paystack_settlements"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_settlement_references" ADD CONSTRAINT "paystack_settlement_references_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_settlements" ADD CONSTRAINT "paystack_settlements_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_settlements" ADD CONSTRAINT "paystack_settlements_explained_by_user_id_users_id_fk" FOREIGN KEY ("explained_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_settlements" ADD CONSTRAINT "paystack_settlements_connection_fk" FOREIGN KEY ("organization_id","entity_id","connection_id","account_ref","mode") REFERENCES "public"."paystack_connections"("organization_id","entity_id","id","account_ref","mode") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_settlements" ADD CONSTRAINT "paystack_settlements_bank_fk" FOREIGN KEY ("organization_id","entity_id","bank_account_id","bank_kind") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","kind") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_settlements" ADD CONSTRAINT "paystack_settlements_gateway_fk" FOREIGN KEY ("organization_id","entity_id","gateway_account_id","gateway_kind") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","kind") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "paystack_settlement_references_reference_idx" ON "paystack_settlement_references" USING btree ("organization_id","entity_id","reference");--> statement-breakpoint
CREATE INDEX "paystack_settlements_list_idx" ON "paystack_settlements" USING btree ("organization_id","entity_id","settled_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "paystack_settlements_flagged_idx" ON "paystack_settlements" USING btree ("organization_id","entity_id","settled_on") WHERE "paystack_settlements"."check" <> 'agrees';--> statement-breakpoint
CREATE INDEX "paystack_settlements_bank_idx" ON "paystack_settlements" USING btree ("organization_id","bank_account_id","settled_on");--> statement-breakpoint
CREATE INDEX "paystack_settlements_connection_idx" ON "paystack_settlements" USING btree ("organization_id","connection_id");--> statement-breakpoint
CREATE INDEX "paystack_settlements_gateway_idx" ON "paystack_settlements" USING btree ("organization_id","gateway_account_id");--> statement-breakpoint
CREATE INDEX "paystack_settlements_explained_by_idx" ON "paystack_settlements" USING btree ("explained_by_user_id") WHERE "paystack_settlements"."explained_by_user_id" is not null;--> statement-breakpoint
ALTER TABLE "paystack_transactions" ADD CONSTRAINT "paystack_transactions_settlement_fk" FOREIGN KEY ("organization_id","entity_id","settlement_id") REFERENCES "public"."paystack_settlements"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "paystack_transactions_settlement_idx" ON "paystack_transactions" USING btree ("organization_id","settlement_id") WHERE "paystack_transactions"."settlement_id" is not null;--> statement-breakpoint
CREATE INDEX "paystack_transactions_unsettled_idx" ON "paystack_transactions" USING btree ("organization_id","entity_id","gateway_account_id","paid_at") WHERE "paystack_transactions"."settlement_id" is null;
