CREATE TYPE "public"."reschedule_reason" AS ENUM('more_time', 'catching_up', 'other');--> statement-breakpoint
CREATE TABLE "schedule_reschedules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"from_version" smallint NOT NULL,
	"to_version" smallint NOT NULL,
	"months" smallint NOT NULL,
	"next_due_on" date NOT NULL,
	"reason" "reschedule_reason" NOT NULL,
	"note" text NOT NULL,
	"currency" char(3) NOT NULL,
	"received" numeric(14, 2) NOT NULL,
	"balance" numeric(14, 2) NOT NULL,
	"amount_ngn" numeric(14, 2) NOT NULL,
	"fx_rate" numeric(18, 6),
	"replaced_months" smallint NOT NULL,
	"replaced_first_due_on" date,
	"rows_before" jsonb NOT NULL,
	"rows_after" jsonb NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"approval_request_id" uuid NOT NULL,
	"approved_by" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_reschedules_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "schedule_reschedules_org_id_subscription_unique" UNIQUE("organization_id","id","subscription_id"),
	CONSTRAINT "schedule_reschedules_months" CHECK ("schedule_reschedules"."months" between 1 and 60),
	CONSTRAINT "schedule_reschedules_versions" CHECK ("schedule_reschedules"."from_version" >= 1 and "schedule_reschedules"."to_version" = "schedule_reschedules"."from_version" + 1),
	CONSTRAINT "schedule_reschedules_note_length" CHECK (char_length("schedule_reschedules"."note") between 3 and 500),
	CONSTRAINT "schedule_reschedules_money" CHECK ("schedule_reschedules"."balance" > 0 and "schedule_reschedules"."received" >= 0 and "schedule_reschedules"."amount_ngn" > 0),
	CONSTRAINT "schedule_reschedules_currency_known" CHECK ("schedule_reschedules"."currency" in ('NGN', 'USD', 'GBP', 'EUR')),
	CONSTRAINT "schedule_reschedules_ngn_has_no_rate" CHECK (("schedule_reschedules"."currency" = 'NGN') = ("schedule_reschedules"."fx_rate" is null)),
	CONSTRAINT "schedule_reschedules_ngn_amount" CHECK ("schedule_reschedules"."currency" <> 'NGN' or "schedule_reschedules"."amount_ngn" = "schedule_reschedules"."balance"),
	CONSTRAINT "schedule_reschedules_rows_arrays" CHECK (jsonb_typeof("schedule_reschedules"."rows_before") = 'array' and jsonb_typeof("schedule_reschedules"."rows_after") = 'array'),
	CONSTRAINT "schedule_reschedules_approved_by_array" CHECK (jsonb_typeof("schedule_reschedules"."approved_by") = 'array')
);
--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD COLUMN "moved_from_allocation_id" uuid;--> statement-breakpoint
ALTER TABLE "schedule_rows" ADD COLUMN "reschedule_id" uuid;--> statement-breakpoint
ALTER TABLE "schedule_rows" ADD COLUMN "split_from_row_id" uuid;--> statement-breakpoint
ALTER TABLE "schedule_reschedules" ADD CONSTRAINT "schedule_reschedules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_reschedules" ADD CONSTRAINT "schedule_reschedules_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_reschedules" ADD CONSTRAINT "schedule_reschedules_subscription_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_reschedules" ADD CONSTRAINT "schedule_reschedules_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_reschedules_subscription_version_unique" ON "schedule_reschedules" USING btree ("subscription_id","to_version");--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_reschedules_request_unique" ON "schedule_reschedules" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "schedule_reschedules_org_subscription_idx" ON "schedule_reschedules" USING btree ("organization_id","subscription_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "schedule_reschedules_requested_by_idx" ON "schedule_reschedules" USING btree ("requested_by_user_id");--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_moved_from_fk" FOREIGN KEY ("organization_id","moved_from_allocation_id") REFERENCES "public"."receipt_allocations"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_rows" ADD CONSTRAINT "schedule_rows_reschedule_fk" FOREIGN KEY ("organization_id","reschedule_id","subscription_id") REFERENCES "public"."schedule_reschedules"("organization_id","id","subscription_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_rows" ADD CONSTRAINT "schedule_rows_split_from_fk" FOREIGN KEY ("organization_id","split_from_row_id","subscription_id") REFERENCES "public"."schedule_rows"("organization_id","id","subscription_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_allocations_moved_from_unique" ON "receipt_allocations" USING btree ("moved_from_allocation_id") WHERE "receipt_allocations"."moved_from_allocation_id" is not null;--> statement-breakpoint
CREATE INDEX "schedule_rows_reschedule_idx" ON "schedule_rows" USING btree ("reschedule_id") WHERE "schedule_rows"."reschedule_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_rows_split_from_unique" ON "schedule_rows" USING btree ("split_from_row_id") WHERE "schedule_rows"."split_from_row_id" is not null;--> statement-breakpoint
ALTER TABLE "schedule_rows" ADD CONSTRAINT "schedule_rows_split_has_reschedule" CHECK ("schedule_rows"."split_from_row_id" is null or "schedule_rows"."reschedule_id" is not null);