-- Three ways to get paid B6 (plan §6 M8, §9a): turning Paystack off from Vento Real Estate's
-- console. Both tables are new and changed only by Vento staff (decision 0015).
-- - `paystack_switches`: the everyone switches (`all`, and `vento` for V4). Append-only: its
--   trigger refuses every update, delete and truncate. Each row names the one it follows, and
--   `unique nulls not distinct (scope, previous_id)` lets only one row follow another (and only
--   one row start a scope), so the chain never forks: the newest is the row nothing follows.
--   No row: `all` is on and `vento` is off.
-- - `paystack_company_stops`: one company stopped, in the organization_overrides shape (a live
--   row, not cleared, at most one per company). Its trigger refuses a delete or truncate, and
--   any update but clearing a live row once (who, when, why and the owners' words together).
-- Locks: adding the foreign keys takes SHARE ROW EXCLUSIVE on `organizations`, `users` and
--   `entities` until the migration commits (writes to them wait; reads don't). The new tables are
--   empty, so the check is instant; run with a short lock_timeout (RUNBOOK, 0140). No backfill.
CREATE TYPE "public"."paystack_switch_scope" AS ENUM('all', 'vento');--> statement-breakpoint
CREATE TABLE "paystack_company_stops" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"customer_message" text NOT NULL,
	"stopped_by_user_id" uuid NOT NULL,
	"cleared_at" timestamp with time zone,
	"cleared_by_user_id" uuid,
	"cleared_reason" text,
	"cleared_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paystack_company_stops_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "paystack_company_stops_reason_length" CHECK (char_length("paystack_company_stops"."reason") between 3 and 500),
	CONSTRAINT "paystack_company_stops_message_length" CHECK (char_length("paystack_company_stops"."customer_message") between 3 and 200),
	CONSTRAINT "paystack_company_stops_cleared_together" CHECK (("paystack_company_stops"."cleared_at" is null) = ("paystack_company_stops"."cleared_by_user_id" is null)
        and ("paystack_company_stops"."cleared_at" is null) = ("paystack_company_stops"."cleared_reason" is null)
        and ("paystack_company_stops"."cleared_at" is null) = ("paystack_company_stops"."cleared_message" is null)),
	CONSTRAINT "paystack_company_stops_cleared_lengths" CHECK ("paystack_company_stops"."cleared_at" is null or (char_length("paystack_company_stops"."cleared_reason") between 3 and 500
        and char_length("paystack_company_stops"."cleared_message") between 3 and 200))
);
--> statement-breakpoint
CREATE TABLE "paystack_switches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"scope" "paystack_switch_scope" NOT NULL,
	"is_on" boolean NOT NULL,
	"previous_id" uuid,
	"reason" text NOT NULL,
	"customer_message" text,
	"changed_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paystack_switches_scope_id_unique" UNIQUE("scope","id"),
	CONSTRAINT "paystack_switches_follows_once" UNIQUE NULLS NOT DISTINCT("scope","previous_id"),
	CONSTRAINT "paystack_switches_reason_length" CHECK (char_length("paystack_switches"."reason") between 3 and 500),
	CONSTRAINT "paystack_switches_off_has_message" CHECK ("paystack_switches"."is_on" or char_length("paystack_switches"."customer_message") between 3 and 200),
	CONSTRAINT "paystack_switches_message_length" CHECK ("paystack_switches"."customer_message" is null or char_length("paystack_switches"."customer_message") between 3 and 200)
);
--> statement-breakpoint
ALTER TABLE "paystack_company_stops" ADD CONSTRAINT "paystack_company_stops_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_company_stops" ADD CONSTRAINT "paystack_company_stops_stopped_by_user_id_users_id_fk" FOREIGN KEY ("stopped_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_company_stops" ADD CONSTRAINT "paystack_company_stops_cleared_by_user_id_users_id_fk" FOREIGN KEY ("cleared_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_company_stops" ADD CONSTRAINT "paystack_company_stops_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_switches" ADD CONSTRAINT "paystack_switches_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paystack_switches" ADD CONSTRAINT "paystack_switches_previous_fk" FOREIGN KEY ("scope","previous_id") REFERENCES "public"."paystack_switches"("scope","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "paystack_company_stops_live_unique" ON "paystack_company_stops" USING btree ("organization_id","entity_id") WHERE "paystack_company_stops"."cleared_at" is null;--> statement-breakpoint
CREATE INDEX "paystack_company_stops_history_idx" ON "paystack_company_stops" USING btree ("organization_id","entity_id","created_at" DESC NULLS LAST);
--> statement-breakpoint
-- The everyone switches: never changed, never removed (a correction is a new row).
CREATE FUNCTION paystack_switches_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'paystack_switches is append-only'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_switches_append_only', DETAIL = lower(TG_OP);
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_switches_append_only
  BEFORE UPDATE OR DELETE ON paystack_switches
  FOR EACH ROW EXECUTE FUNCTION paystack_switches_append_only();
--> statement-breakpoint
CREATE TRIGGER paystack_switches_no_truncate
  BEFORE TRUNCATE ON paystack_switches
  FOR EACH STATEMENT EXECUTE FUNCTION paystack_switches_append_only();
--> statement-breakpoint
-- A company stop: never removed; the only change is clearing a live one, once.
CREATE FUNCTION paystack_company_stops_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'paystack_company_stops are never removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_company_stops_flow', DETAIL = lower(TG_OP);
  END IF;
  IF (NEW.id, NEW.organization_id, NEW.entity_id, NEW.reason, NEW.customer_message,
      NEW.stopped_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.organization_id, OLD.entity_id, OLD.reason, OLD.customer_message,
      OLD.stopped_by_user_id, OLD.created_at)
     OR OLD.cleared_at IS NOT NULL OR NEW.cleared_at IS NULL THEN
    RAISE EXCEPTION 'paystack_company_stops: only clearing a live stop, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_company_stops_flow', DETAIL = 'cleared';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_company_stops_flow
  BEFORE UPDATE OR DELETE ON paystack_company_stops
  FOR EACH ROW EXECUTE FUNCTION paystack_company_stops_flow();
--> statement-breakpoint
CREATE TRIGGER paystack_company_stops_no_truncate
  BEFORE TRUNCATE ON paystack_company_stops
  FOR EACH STATEMENT EXECUTE FUNCTION paystack_company_stops_flow();
