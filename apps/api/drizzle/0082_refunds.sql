CREATE TABLE "refund_payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"refund_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"paid_on" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"fx_rate" numeric(18, 6),
	"fx_rate_source" "fx_rate_source",
	"fx_rate_date" date,
	"amount_ngn" numeric(14, 2) NOT NULL,
	"fx_rate_off" boolean DEFAULT false NOT NULL,
	"collection_account_id" uuid NOT NULL,
	"bank_reference" text,
	"note" text,
	"recorded_by_user_id" uuid NOT NULL,
	"request_key" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refund_payments_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "refund_payments_amount_positive" CHECK ("refund_payments"."amount" > 0),
	CONSTRAINT "refund_payments_currency_known" CHECK ("refund_payments"."currency" in ('NGN', 'USD', 'GBP', 'EUR')),
	CONSTRAINT "refund_payments_ngn_has_no_rate" CHECK (("refund_payments"."currency" = 'NGN') = ("refund_payments"."fx_rate" is null)),
	CONSTRAINT "refund_payments_fx_together" CHECK (num_nonnulls("refund_payments"."fx_rate", "refund_payments"."fx_rate_source", "refund_payments"."fx_rate_date") in (0, 3)),
	CONSTRAINT "refund_payments_fx_rate_positive" CHECK ("refund_payments"."fx_rate" is null or "refund_payments"."fx_rate" > 0),
	CONSTRAINT "refund_payments_amount_ngn" CHECK ("refund_payments"."amount_ngn" = case when "refund_payments"."currency" = 'NGN' then "refund_payments"."amount" else round("refund_payments"."amount" * "refund_payments"."fx_rate", 2) end),
	CONSTRAINT "refund_payments_rate_off_foreign" CHECK (not "refund_payments"."fx_rate_off" or "refund_payments"."currency" <> 'NGN'),
	CONSTRAINT "refund_payments_bank_reference_length" CHECK ("refund_payments"."bank_reference" is null or char_length("refund_payments"."bank_reference") between 1 and 80),
	CONSTRAINT "refund_payments_note_length" CHECK ("refund_payments"."note" is null or char_length("refund_payments"."note") between 1 and 300)
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"ending_id" uuid,
	"currency" char(3) NOT NULL,
	"received" numeric(14, 2) NOT NULL,
	"received_ngn" numeric(14, 2) NOT NULL,
	"terms_percent" numeric(5, 2) NOT NULL,
	"terms_clause" text,
	"kept" numeric(14, 2) NOT NULL,
	"due" numeric(14, 2) NOT NULL,
	"fx_rate" numeric(18, 6),
	"kept_ngn" numeric(14, 2) NOT NULL,
	"due_ngn" numeric(14, 2) NOT NULL,
	"change_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "refunds_org_id_subscription_currency_entity_unique" UNIQUE("organization_id","id","subscription_id","currency","entity_id"),
	CONSTRAINT "refunds_currency_known" CHECK ("refunds"."currency" in ('NGN', 'USD', 'GBP', 'EUR')),
	CONSTRAINT "refunds_received_positive" CHECK ("refunds"."received" > 0 and "refunds"."received_ngn" > 0),
	CONSTRAINT "refunds_kept_range" CHECK ("refunds"."kept" >= 0 and "refunds"."kept" <= "refunds"."received"),
	CONSTRAINT "refunds_due" CHECK ("refunds"."due" = "refunds"."received" - "refunds"."kept"),
	CONSTRAINT "refunds_terms_percent" CHECK ("refunds"."terms_percent" between 0 and 100),
	CONSTRAINT "refunds_kept_by_terms" CHECK ("refunds"."change_reason" is not null or "refunds"."kept" = round("refunds"."received" * "refunds"."terms_percent" / 100, 2)),
	CONSTRAINT "refunds_change_reason_length" CHECK ("refunds"."change_reason" is null or char_length("refunds"."change_reason") between 3 and 300),
	CONSTRAINT "refunds_terms_clause_length" CHECK ("refunds"."terms_clause" is null or char_length("refunds"."terms_clause") between 1 and 20),
	CONSTRAINT "refunds_fx_rate" CHECK (("refunds"."currency" = 'NGN') = ("refunds"."fx_rate" is null) and ("refunds"."fx_rate" is null or "refunds"."fx_rate" > 0)),
	CONSTRAINT "refunds_ngn" CHECK ("refunds"."kept_ngn" = case when "refunds"."currency" = 'NGN' then "refunds"."kept" else round("refunds"."kept" * "refunds"."fx_rate", 2) end
        and "refunds"."due_ngn" = case when "refunds"."currency" = 'NGN' then "refunds"."due" else round("refunds"."due" * "refunds"."fx_rate", 2) end)
);
--> statement-breakpoint
ALTER TABLE "project_letter_terms" ADD COLUMN "cancel_keep_percent" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_letter_terms" ADD COLUMN "cancel_clause" text;--> statement-breakpoint
ALTER TABLE "project_letter_terms" ADD COLUMN "default_keep_percent" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_letter_terms" ADD COLUMN "default_clause" text;--> statement-breakpoint
ALTER TABLE "refund_payments" ADD CONSTRAINT "refund_payments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_payments" ADD CONSTRAINT "refund_payments_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_payments" ADD CONSTRAINT "refund_payments_refund_fk" FOREIGN KEY ("organization_id","refund_id","subscription_id","currency","entity_id") REFERENCES "public"."refunds"("organization_id","id","subscription_id","currency","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_payments" ADD CONSTRAINT "refund_payments_collection_account_fk" FOREIGN KEY ("organization_id","entity_id","collection_account_id","currency") REFERENCES "public"."collection_accounts"("organization_id","entity_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_subscription_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_subscription_currency_fk" FOREIGN KEY ("organization_id","subscription_id","currency") REFERENCES "public"."subscriptions"("organization_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "refund_payments_org_refund_idx" ON "refund_payments" USING btree ("organization_id","refund_id","paid_on");--> statement-breakpoint
CREATE INDEX "refund_payments_org_entity_paid_idx" ON "refund_payments" USING btree ("organization_id","entity_id","paid_on" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "refund_payments_org_request_key_unique" ON "refund_payments" USING btree ("organization_id","request_key") WHERE "refund_payments"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "refund_payments_account_idx" ON "refund_payments" USING btree ("organization_id","collection_account_id");--> statement-breakpoint
CREATE INDEX "refund_payments_recorded_by_idx" ON "refund_payments" USING btree ("recorded_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_subscription_unique" ON "refunds" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "refunds_org_entity_created_idx" ON "refunds" USING btree ("organization_id","entity_id","created_at");--> statement-breakpoint
ALTER TABLE "project_letter_terms" ADD CONSTRAINT "project_letter_terms_keep_percent" CHECK ("project_letter_terms"."cancel_keep_percent" between 0 and 100 and "project_letter_terms"."default_keep_percent" between 0 and 100);--> statement-breakpoint
ALTER TABLE "project_letter_terms" ADD CONSTRAINT "project_letter_terms_clause_length" CHECK (("project_letter_terms"."cancel_clause" is null or char_length("project_letter_terms"."cancel_clause") between 1 and 20)
        and ("project_letter_terms"."default_clause" is null or char_length("project_letter_terms"."default_clause") between 1 and 20));