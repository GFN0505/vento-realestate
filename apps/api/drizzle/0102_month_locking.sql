CREATE TYPE "public"."period_lock_kind" AS ENUM('locked', 'reopened');--> statement-breakpoint
CREATE TABLE "period_locks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"kind" "period_lock_kind" NOT NULL,
	"span_from" date NOT NULL,
	"span_to" date NOT NULL,
	"previous_through" date,
	"through" date,
	"reason" text,
	"open_count" smallint DEFAULT 0 NOT NULL,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approval_request_id" uuid,
	"no_approver" boolean DEFAULT false NOT NULL,
	"by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "period_locks_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "period_locks_span" CHECK ("period_locks"."span_from" <= "period_locks"."span_to"
        and "period_locks"."span_to" = (date_trunc('month', "period_locks"."span_to") + interval '1 month - 1 day')::date),
	CONSTRAINT "period_locks_locked" CHECK ("period_locks"."kind" <> 'locked' or ("period_locks"."through" is not null and "period_locks"."through" = "period_locks"."span_to"
        and ("period_locks"."previous_through" is null or "period_locks"."through" > "period_locks"."previous_through")
        and ("period_locks"."open_count" = 0 or "period_locks"."reason" is not null)
        and "period_locks"."approval_request_id" is null and not "period_locks"."no_approver")),
	CONSTRAINT "period_locks_reopened" CHECK ("period_locks"."kind" <> 'reopened' or ("period_locks"."previous_through" is not null
        and "period_locks"."previous_through" = "period_locks"."span_to"
        and ("period_locks"."through" is null or "period_locks"."through" < "period_locks"."previous_through")
        and "period_locks"."reason" is not null and "period_locks"."open_count" = 0
        and ("period_locks"."approval_request_id" is not null or "period_locks"."no_approver"))),
	CONSTRAINT "period_locks_reason" CHECK ("period_locks"."reason" is null or char_length("period_locks"."reason") between 3 and 500),
	CONSTRAINT "period_locks_open_count" CHECK ("period_locks"."open_count" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "books_settings" DROP CONSTRAINT "books_settings_locked";--> statement-breakpoint
ALTER TABLE "period_locks" ADD CONSTRAINT "period_locks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_locks" ADD CONSTRAINT "period_locks_by_user_id_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_locks" ADD CONSTRAINT "period_locks_books_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."books_settings"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_locks" ADD CONSTRAINT "period_locks_approval_fk" FOREIGN KEY ("organization_id","approval_request_id") REFERENCES "public"."approval_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "period_locks_history_idx" ON "period_locks" USING btree ("organization_id","entity_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "period_locks_approval_idx" ON "period_locks" USING btree ("organization_id","approval_request_id") WHERE "period_locks"."approval_request_id" is not null;--> statement-breakpoint
CREATE INDEX "period_locks_by_user_idx" ON "period_locks" USING btree ("by_user_id");--> statement-breakpoint
ALTER TABLE "books_settings" ADD CONSTRAINT "books_settings_locked" CHECK ("books_settings"."locked_through" is null or ("books_settings"."started_at" is not null
        and "books_settings"."locked_through" > "books_settings"."ledger_start_on"
        and "books_settings"."locked_through" = (date_trunc('month', "books_settings"."locked_through") + interval '1 month - 1 day')::date));