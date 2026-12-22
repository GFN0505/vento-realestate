-- Sales slice 7 PR 5 (plan §3, decision 0051): refunds were left without their ending until now
-- (PR 4); the table only ever held test data. Stop here rather than guess an ending for one.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM refunds WHERE ending_id IS NULL) THEN
    RAISE EXCEPTION 'refunds without an ending exist; they predate endings and must be removed by hand before 0084';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE TYPE "public"."subscription_end_kind" AS ENUM('cancelled', 'defaulted');--> statement-breakpoint
CREATE TYPE "public"."subscription_end_reason" AS ENUM('buyer_asked', 'offer_withdrawn', 'missed_payments', 'other');--> statement-breakpoint
CREATE TABLE "subscription_endings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"kind" "subscription_end_kind" NOT NULL,
	"reason" "subscription_end_reason" NOT NULL,
	"note" text NOT NULL,
	"ended_on" date NOT NULL,
	"status_before" "subscription_status" NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"approval_request_id" uuid,
	"approved_by" jsonb,
	"received" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_endings_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "subscription_endings_org_id_subscription_unique" UNIQUE("organization_id","id","subscription_id"),
	CONSTRAINT "subscription_endings_reason_fits" CHECK (("subscription_endings"."reason" not in ('buyer_asked', 'offer_withdrawn') or "subscription_endings"."kind" = 'cancelled')
        and ("subscription_endings"."reason" <> 'missed_payments' or "subscription_endings"."kind" = 'defaulted')),
	CONSTRAINT "subscription_endings_status_before" CHECK ("subscription_endings"."status_before" in ('offered', 'active')
        and ("subscription_endings"."kind" <> 'defaulted' or "subscription_endings"."status_before" = 'active')),
	CONSTRAINT "subscription_endings_note_length" CHECK (char_length("subscription_endings"."note") between 3 and 500),
	CONSTRAINT "subscription_endings_approval_together" CHECK (("subscription_endings"."approval_request_id" is null) = ("subscription_endings"."approved_by" is null)),
	CONSTRAINT "subscription_endings_approval_when_received" CHECK ("subscription_endings"."received" >= 0 and ("subscription_endings"."approval_request_id" is null) = ("subscription_endings"."received" = 0)),
	CONSTRAINT "subscription_endings_currency_known" CHECK ("subscription_endings"."currency" in ('NGN', 'USD', 'GBP', 'EUR'))
);
--> statement-breakpoint
ALTER TABLE "refunds" ALTER COLUMN "ending_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "subscription_endings" ADD CONSTRAINT "subscription_endings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_endings" ADD CONSTRAINT "subscription_endings_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_endings" ADD CONSTRAINT "subscription_endings_subscription_unit_fk" FOREIGN KEY ("organization_id","subscription_id","unit_id") REFERENCES "public"."subscriptions"("organization_id","id","unit_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_endings" ADD CONSTRAINT "subscription_endings_subscription_entity_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_endings" ADD CONSTRAINT "subscription_endings_subscription_currency_fk" FOREIGN KEY ("organization_id","subscription_id","currency") REFERENCES "public"."subscriptions"("organization_id","id","currency") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_endings" ADD CONSTRAINT "subscription_endings_unit_fk" FOREIGN KEY ("organization_id","project_id","unit_id") REFERENCES "public"."units"("organization_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_endings" ADD CONSTRAINT "subscription_endings_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_endings_subscription_unique" ON "subscription_endings" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "subscription_endings_org_entity_ended_idx" ON "subscription_endings" USING btree ("organization_id","entity_id","ended_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "subscription_endings_org_project_idx" ON "subscription_endings" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "subscription_endings_org_unit_idx" ON "subscription_endings" USING btree ("organization_id","unit_id");--> statement-breakpoint
CREATE INDEX "subscription_endings_request_idx" ON "subscription_endings" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "subscription_endings_requested_by_idx" ON "subscription_endings" USING btree ("requested_by_user_id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_ending_fk" FOREIGN KEY ("organization_id","ending_id","subscription_id") REFERENCES "public"."subscription_endings"("organization_id","id","subscription_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_ending_unique" ON "refunds" USING btree ("ending_id");