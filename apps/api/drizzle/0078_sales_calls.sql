CREATE TYPE "public"."call_outcome" AS ENUM('reached', 'no_answer', 'promised_to_pay', 'disputes');--> statement-breakpoint
CREATE TABLE "sales_calls" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"outcome" "call_outcome" NOT NULL,
	"note" text,
	"promise_on" date,
	"logged_by_user_id" uuid NOT NULL,
	"note_removed_at" timestamp with time zone,
	"note_removed_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_calls_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "sales_calls_promise_with_outcome" CHECK (("sales_calls"."outcome" = 'promised_to_pay') = ("sales_calls"."promise_on" is not null)),
	CONSTRAINT "sales_calls_note_removed_together" CHECK (("sales_calls"."note_removed_at" is null) = ("sales_calls"."note_removed_by_user_id" is null) and ("sales_calls"."note_removed_at" is null or "sales_calls"."note" is null)),
	CONSTRAINT "sales_calls_note_length" CHECK ("sales_calls"."note" is null or char_length("sales_calls"."note") between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "sales_calls" ADD CONSTRAINT "sales_calls_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_calls" ADD CONSTRAINT "sales_calls_logged_by_user_id_users_id_fk" FOREIGN KEY ("logged_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_calls" ADD CONSTRAINT "sales_calls_note_removed_by_user_id_users_id_fk" FOREIGN KEY ("note_removed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_calls" ADD CONSTRAINT "sales_calls_subscription_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_calls" ADD CONSTRAINT "sales_calls_contact_fk" FOREIGN KEY ("organization_id","contact_id") REFERENCES "public"."contacts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_calls_org_subscription_idx" ON "sales_calls" USING btree ("organization_id","subscription_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "sales_calls_org_promise_idx" ON "sales_calls" USING btree ("organization_id","promise_on") WHERE "sales_calls"."promise_on" is not null;--> statement-breakpoint
CREATE INDEX "sales_calls_org_contact_idx" ON "sales_calls" USING btree ("organization_id","contact_id");--> statement-breakpoint
CREATE INDEX "sales_calls_logged_by_idx" ON "sales_calls" USING btree ("logged_by_user_id");--> statement-breakpoint
CREATE INDEX "sales_calls_note_removed_by_idx" ON "sales_calls" USING btree ("note_removed_by_user_id");