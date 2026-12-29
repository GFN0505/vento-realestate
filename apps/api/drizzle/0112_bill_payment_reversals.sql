-- Finance slice 9 PR 3 (plan §3 `0112`, decision 0084): a bill payment's reversal, written by the
-- last approval of its request. One per payment; the payment it names stays as recorded. Its
-- guards are in 0113. A new, empty table.
CREATE TABLE "bill_payment_reversals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"bill_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"reversed_on" date NOT NULL,
	"approval_request_id" uuid NOT NULL,
	"asked_by_user_id" uuid NOT NULL,
	"reversed_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bill_payment_reversals_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "bill_payment_reversals_payment_unique" UNIQUE("payment_id"),
	CONSTRAINT "bill_payment_reversals_reason" CHECK (char_length("bill_payment_reversals"."reason") between 3 and 300)
);
--> statement-breakpoint
ALTER TABLE "bill_payment_reversals" ADD CONSTRAINT "bill_payment_reversals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payment_reversals" ADD CONSTRAINT "bill_payment_reversals_asked_by_user_id_users_id_fk" FOREIGN KEY ("asked_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payment_reversals" ADD CONSTRAINT "bill_payment_reversals_reversed_by_user_id_users_id_fk" FOREIGN KEY ("reversed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payment_reversals" ADD CONSTRAINT "bill_payment_reversals_payment_fk" FOREIGN KEY ("organization_id","entity_id","bill_id","payment_id") REFERENCES "public"."bill_payments"("organization_id","entity_id","bill_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_payment_reversals" ADD CONSTRAINT "bill_payment_reversals_request_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_payment_reversals_entity_day_idx" ON "bill_payment_reversals" USING btree ("organization_id","entity_id","reversed_on");--> statement-breakpoint
CREATE INDEX "bill_payment_reversals_bill_idx" ON "bill_payment_reversals" USING btree ("organization_id","bill_id");--> statement-breakpoint
CREATE INDEX "bill_payment_reversals_request_idx" ON "bill_payment_reversals" USING btree ("organization_id","approval_request_id");--> statement-breakpoint
CREATE INDEX "bill_payment_reversals_asked_by_idx" ON "bill_payment_reversals" USING btree ("asked_by_user_id");--> statement-breakpoint
CREATE INDEX "bill_payment_reversals_reversed_by_idx" ON "bill_payment_reversals" USING btree ("reversed_by_user_id");