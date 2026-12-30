-- Finance slice 12 PR 1 (plan §3 "0124"; decision 0089): Paystack transactions, Unmatched money
-- in, and receipts that Paystack recorded. `provider_event_status` gains `ignored` and
-- `ledger_source` gains `unmatched_money` here; 0125 uses them once committed (the journal
-- pair check moves there, as 0114/0115 did). On receipts, the one large table: a nullable
-- column, a NOT NULL dropped (metadata only), and a check and a key added NOT VALID then
-- validated (every row has a recorder and no transaction, so each passes in one scan). Files'
-- uploader check lets a Paystack receipt's PDF name nobody (no person drew it), NOT VALID then
-- validated. Pre-deploy: `select count(*) from receipts`; `select count(*) from files`.
CREATE TYPE "public"."paystack_transaction_outcome" AS ENUM('receipted', 'queued');--> statement-breakpoint
CREATE TYPE "public"."unmatched_reason" AS ENUM('unknown_account', 'not_from_vento', 'currency_not_ngn', 'amount_differs', 'checkout_mismatch', 'no_open_sale', 'sale_closed', 'books_locked', 'before_books_start');--> statement-breakpoint
CREATE TYPE "public"."unmatched_source" AS ENUM('paystack');--> statement-breakpoint
CREATE TYPE "public"."unmatched_status" AS ENUM('open', 'resolved', 'dismissed');--> statement-breakpoint
ALTER TYPE "public"."ledger_source" ADD VALUE 'unmatched_money';--> statement-breakpoint
ALTER TYPE "public"."provider_event_status" ADD VALUE 'ignored';--> statement-breakpoint
CREATE TABLE "paystack_transactions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"account_ref" uuid NOT NULL,
	"mode" "paystack_mode" NOT NULL,
	"reference" text NOT NULL,
	"paystack_id" text,
	"channel" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"charged_amount" numeric(14, 2) NOT NULL,
	"asked_amount" numeric(14, 2),
	"fees" numeric(14, 2),
	"currency" char(3) NOT NULL,
	"paid_at" timestamp with time zone NOT NULL,
	"received_on" date NOT NULL,
	"customer_code" text,
	"receiver_account_number" text,
	"virtual_account_id" uuid,
	"checkout_id" uuid,
	"gateway_account_id" uuid NOT NULL,
	"gateway_kind" "collection_account_kind" DEFAULT 'gateway' NOT NULL,
	"outcome" "paystack_transaction_outcome" NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paystack_transactions_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "paystack_transactions_org_entity_id_unique" UNIQUE("organization_id","entity_id","id"),
	CONSTRAINT "paystack_transactions_receipt_key_unique" UNIQUE("organization_id","entity_id","id","gateway_account_id"),
	CONSTRAINT "paystack_transactions_outcome_key_unique" UNIQUE("organization_id","entity_id","id","outcome"),
	CONSTRAINT "paystack_transactions_reference_unique" UNIQUE("organization_id","entity_id","account_ref","mode","reference"),
	CONSTRAINT "paystack_transactions_amount_positive" CHECK ("paystack_transactions"."amount" > 0),
	CONSTRAINT "paystack_transactions_credited_within_charged" CHECK ("paystack_transactions"."amount" <= "paystack_transactions"."charged_amount"),
	CONSTRAINT "paystack_transactions_asked_positive" CHECK ("paystack_transactions"."asked_amount" is null or "paystack_transactions"."asked_amount" > 0),
	CONSTRAINT "paystack_transactions_fees" CHECK ("paystack_transactions"."fees" is null or "paystack_transactions"."fees" >= 0),
	CONSTRAINT "paystack_transactions_currency" CHECK ("paystack_transactions"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "paystack_transactions_gateway_kind" CHECK ("paystack_transactions"."gateway_kind" = 'gateway'),
	CONSTRAINT "paystack_transactions_reference_length" CHECK (char_length("paystack_transactions"."reference") between 1 and 200),
	CONSTRAINT "paystack_transactions_channel_length" CHECK (char_length("paystack_transactions"."channel") between 1 and 40),
	CONSTRAINT "paystack_transactions_receipted_ngn" CHECK ("paystack_transactions"."outcome" <> 'receipted' or "paystack_transactions"."currency" = 'NGN')
);
--> statement-breakpoint
CREATE TABLE "unmatched_money" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"source" "unmatched_source" DEFAULT 'paystack' NOT NULL,
	"paystack_transaction_id" uuid NOT NULL,
	"transaction_outcome" "paystack_transaction_outcome" DEFAULT 'queued' NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"received_on" date NOT NULL,
	"reason" "unmatched_reason" NOT NULL,
	"contact_id" uuid,
	"subscription_id" uuid,
	"payer" text,
	"narration" text,
	"status" "unmatched_status" DEFAULT 'open' NOT NULL,
	"personal_data_scrubbed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unmatched_money_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "unmatched_money_transaction_unique" UNIQUE("paystack_transaction_id"),
	CONSTRAINT "unmatched_money_queued" CHECK ("unmatched_money"."transaction_outcome" = 'queued'),
	CONSTRAINT "unmatched_money_amount_positive" CHECK ("unmatched_money"."amount" > 0),
	CONSTRAINT "unmatched_money_currency" CHECK ("unmatched_money"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "unmatched_money_open" CHECK ("unmatched_money"."status" = 'open'),
	CONSTRAINT "unmatched_money_payer_length" CHECK ("unmatched_money"."payer" is null or char_length("unmatched_money"."payer") between 1 and 120),
	CONSTRAINT "unmatched_money_narration_length" CHECK ("unmatched_money"."narration" is null or char_length("unmatched_money"."narration") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_uploader_or_application";--> statement-breakpoint
ALTER TABLE "receipts" ALTER COLUMN "recorded_by_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "paystack_transaction_id" uuid;--> statement-breakpoint
ALTER TABLE "virtual_accounts" ADD CONSTRAINT "virtual_accounts_org_entity_id_unique" UNIQUE("organization_id","entity_id","id");--> statement-breakpoint
ALTER TABLE "paystack_transactions" ADD CONSTRAINT "paystack_transactions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_transactions" ADD CONSTRAINT "paystack_transactions_connection_fk" FOREIGN KEY ("organization_id","entity_id","connection_id","account_ref","mode") REFERENCES "public"."paystack_connections"("organization_id","entity_id","id","account_ref","mode") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_transactions" ADD CONSTRAINT "paystack_transactions_gateway_fk" FOREIGN KEY ("organization_id","entity_id","gateway_account_id","gateway_kind") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","kind") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_transactions" ADD CONSTRAINT "paystack_transactions_virtual_account_fk" FOREIGN KEY ("organization_id","entity_id","virtual_account_id") REFERENCES "public"."virtual_accounts"("organization_id","entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_transaction_fk" FOREIGN KEY ("organization_id","entity_id","paystack_transaction_id","transaction_outcome") REFERENCES "public"."paystack_transactions"("organization_id","entity_id","id","outcome") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_contact_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."contacts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unmatched_money" ADD CONSTRAINT "unmatched_money_subscription_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "paystack_transactions_paid_idx" ON "paystack_transactions" USING btree ("organization_id","entity_id","paid_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "paystack_transactions_checkout_unique" ON "paystack_transactions" USING btree ("organization_id","checkout_id") WHERE "paystack_transactions"."checkout_id" is not null;--> statement-breakpoint
CREATE INDEX "paystack_transactions_connection_idx" ON "paystack_transactions" USING btree ("organization_id","connection_id");--> statement-breakpoint
CREATE INDEX "paystack_transactions_gateway_idx" ON "paystack_transactions" USING btree ("organization_id","gateway_account_id");--> statement-breakpoint
CREATE INDEX "paystack_transactions_virtual_account_idx" ON "paystack_transactions" USING btree ("organization_id","virtual_account_id") WHERE "paystack_transactions"."virtual_account_id" is not null;--> statement-breakpoint
CREATE INDEX "unmatched_money_list_idx" ON "unmatched_money" USING btree ("organization_id","entity_id","status","received_on");--> statement-breakpoint
CREATE INDEX "unmatched_money_contact_idx" ON "unmatched_money" USING btree ("organization_id","contact_id") WHERE "unmatched_money"."contact_id" is not null;--> statement-breakpoint
CREATE INDEX "unmatched_money_subscription_idx" ON "unmatched_money" USING btree ("organization_id","subscription_id") WHERE "unmatched_money"."subscription_id" is not null;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_paystack_transaction_fk" FOREIGN KEY ("organization_id","entity_id","paystack_transaction_id","collection_account_id") REFERENCES "public"."paystack_transactions"("organization_id","entity_id","id","gateway_account_id") ON DELETE no action ON UPDATE no action NOT VALID;--> statement-breakpoint
ALTER TABLE "receipts" VALIDATE CONSTRAINT "receipts_paystack_transaction_fk";--> statement-breakpoint
CREATE INDEX "receipts_paystack_transaction_idx" ON "receipts" USING btree ("organization_id","paystack_transaction_id") WHERE "receipts"."paystack_transaction_id" is not null;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_uploader_or_application" CHECK ("files"."uploaded_by_user_id" is not null or "files"."purpose"::text in ('application_document', 'receipt_pdf')) NOT VALID;--> statement-breakpoint
ALTER TABLE "files" VALIDATE CONSTRAINT "files_uploader_or_application";--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_recorder" CHECK ("receipts"."recorded_by_user_id" is not null or "receipts"."paystack_transaction_id" is not null) NOT VALID;--> statement-breakpoint
ALTER TABLE "receipts" VALIDATE CONSTRAINT "receipts_recorder";