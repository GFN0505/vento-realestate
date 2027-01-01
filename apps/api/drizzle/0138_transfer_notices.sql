ALTER TABLE "payment_page_accounts" ADD CONSTRAINT "payment_page_accounts_org_id_link_unique" UNIQUE("organization_id","id","link_id");--> statement-breakpoint
CREATE TYPE "public"."transfer_notice_not_seen_reason" AS ENUM('not_in_account', 'amount_differs', 'send_proof', 'date_differs');--> statement-breakpoint
CREATE TYPE "public"."transfer_notice_status" AS ENUM('waiting', 'received', 'not_seen');--> statement-breakpoint
CREATE TABLE "transfer_notices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"shown_accounts_id" uuid NOT NULL,
	"shown_changed" boolean DEFAULT false NOT NULL,
	"sent_from" text,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"sent_on" date NOT NULL,
	"bank_reference" text,
	"status" "transfer_notice_status" DEFAULT 'waiting' NOT NULL,
	"receipt_id" uuid,
	"reason" "transfer_notice_not_seen_reason",
	"note" text,
	"closed_by_user_id" uuid,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transfer_notices_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "transfer_notices_amount_positive" CHECK ("transfer_notices"."amount" > 0),
	CONSTRAINT "transfer_notices_currency_known" CHECK ("transfer_notices"."currency" in ('NGN', 'USD', 'GBP', 'EUR')),
	CONSTRAINT "transfer_notices_reference_shape" CHECK ("transfer_notices"."bank_reference" is null or (char_length("transfer_notices"."bank_reference") between 1 and 40
        and "transfer_notices"."bank_reference" ~ '^[A-Za-z0-9 ./_-]+$')),
	CONSTRAINT "transfer_notices_received_has_receipt" CHECK (("transfer_notices"."status" = 'received') = ("transfer_notices"."receipt_id" is not null)),
	CONSTRAINT "transfer_notices_not_seen_has_reason" CHECK ("transfer_notices"."status" <> 'not_seen' or "transfer_notices"."reason" is not null),
	CONSTRAINT "transfer_notices_note_length" CHECK ("transfer_notices"."note" is null or char_length(btrim("transfer_notices"."note")) between 3 and 300),
	CONSTRAINT "transfer_notices_closed_pair" CHECK (("transfer_notices"."status" = 'waiting') = ("transfer_notices"."closed_at" is null)
        and ("transfer_notices"."closed_at" is null) = ("transfer_notices"."closed_by_user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "transfer_notices" ADD CONSTRAINT "transfer_notices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_notices" ADD CONSTRAINT "transfer_notices_closed_by_user_id_users_id_fk" FOREIGN KEY ("closed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_notices" ADD CONSTRAINT "transfer_notices_sale_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_notices" ADD CONSTRAINT "transfer_notices_sale_currency_fk" FOREIGN KEY ("organization_id","subscription_id","currency") REFERENCES "public"."subscriptions"("organization_id","id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_notices" ADD CONSTRAINT "transfer_notices_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_notices" ADD CONSTRAINT "transfer_notices_link_fk" FOREIGN KEY ("organization_id","link_id","subscription_id") REFERENCES "public"."payment_links"("organization_id","id","subscription_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_notices" ADD CONSTRAINT "transfer_notices_shown_fk" FOREIGN KEY ("organization_id","shown_accounts_id","link_id") REFERENCES "public"."payment_page_accounts"("organization_id","id","link_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_notices" ADD CONSTRAINT "transfer_notices_receipt_fk" FOREIGN KEY ("organization_id","receipt_id","subscription_id","currency") REFERENCES "public"."receipts"("organization_id","id","subscription_id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_notices_waiting_unique" ON "transfer_notices" USING btree ("organization_id","subscription_id","amount","sent_on") WHERE "transfer_notices"."status" = 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_notices_receipt_unique" ON "transfer_notices" USING btree ("organization_id","receipt_id") WHERE "transfer_notices"."receipt_id" is not null;--> statement-breakpoint
CREATE INDEX "transfer_notices_list_idx" ON "transfer_notices" USING btree ("organization_id","entity_id","status","created_at");--> statement-breakpoint
CREATE INDEX "transfer_notices_sale_idx" ON "transfer_notices" USING btree ("organization_id","subscription_id","status");--> statement-breakpoint
CREATE INDEX "transfer_notices_closed_by_idx" ON "transfer_notices" USING btree ("closed_by_user_id") WHERE "transfer_notices"."closed_by_user_id" is not null;--> statement-breakpoint
-- Three ways to get paid B3a (plan §3 "Transfer notice", §6 M2; decisions 0091, 0097). The app
-- connects as the table owner, so a trigger, not a grant, keeps the flow:
-- - what the buyer said never changes, and a notice is never removed;
-- - the moves are waiting → received | not_seen, not_seen → received (found later), and
--   received → waiting only when its receipt is reversed, with the receipt and the closing cleared;
-- - how a notice was closed (reason, note, who, when, the receipt) never changes except by a move,
--   and the move keeps the reason and note it had;
-- - one redaction for a retention job (none runs yet): on a closed notice, the bank reference, the
--   note and the network set to null, nothing else changing.
-- The migration's locks are on tables that are new or tiny (payment_page_accounts has days of
-- rows). The function pins its search_path (0057) and raises check_violation naming itself in
-- CONSTRAINT, as 0137's does.
CREATE FUNCTION transfer_notices_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  redaction boolean;
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'transfer_notices are never removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transfer_notices_flow', DETAIL = lower(TG_OP);
  END IF;
  redaction := OLD.status <> 'waiting' AND NEW.status = OLD.status
    AND NEW.bank_reference IS NULL AND NEW.note IS NULL AND NEW.sent_from IS NULL
    AND (OLD.bank_reference IS NOT NULL OR OLD.note IS NOT NULL OR OLD.sent_from IS NOT NULL);
  IF (NEW.organization_id, NEW.entity_id, NEW.subscription_id, NEW.link_id, NEW.shown_accounts_id,
      NEW.shown_changed, NEW.amount, NEW.currency, NEW.sent_on, NEW.created_at)
     IS DISTINCT FROM
     (OLD.organization_id, OLD.entity_id, OLD.subscription_id, OLD.link_id, OLD.shown_accounts_id,
      OLD.shown_changed, OLD.amount, OLD.currency, OLD.sent_on, OLD.created_at)
     OR (NOT redaction AND (NEW.bank_reference, NEW.sent_from) IS DISTINCT FROM
       (OLD.bank_reference, OLD.sent_from)) THEN
    RAISE EXCEPTION 'transfer_notices: what the buyer said never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transfer_notices_flow', DETAIL = 'said';
  END IF;
  IF NEW.status = OLD.status THEN
    IF (NEW.receipt_id, NEW.reason, NEW.closed_at, NEW.closed_by_user_id)
         IS DISTINCT FROM (OLD.receipt_id, OLD.reason, OLD.closed_at, OLD.closed_by_user_id)
       OR (NOT redaction AND NEW.note IS DISTINCT FROM OLD.note) THEN
      RAISE EXCEPTION 'transfer_notices: how a notice was closed never changes'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'transfer_notices_flow', DETAIL = 'closed';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'waiting' AND NEW.status IN ('received', 'not_seen') THEN
    RETURN NEW;
  END IF;
  IF (NEW.reason, NEW.note) IS DISTINCT FROM (OLD.reason, OLD.note) THEN
    RAISE EXCEPTION 'transfer_notices: a move keeps the reason and note'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transfer_notices_flow', DETAIL = 'reason';
  END IF;
  IF OLD.status = 'not_seen' AND NEW.status = 'received' THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'received' AND NEW.status = 'waiting'
     AND NEW.receipt_id IS NULL AND NEW.closed_at IS NULL AND NEW.closed_by_user_id IS NULL
     AND EXISTS (SELECT 1 FROM receipts r WHERE r.organization_id = OLD.organization_id
       AND r.id = OLD.receipt_id AND r.status = 'reversed') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'transfer_notices: % to % is not a move', OLD.status, NEW.status
    USING ERRCODE = 'check_violation', CONSTRAINT = 'transfer_notices_flow', DETAIL = 'status';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER transfer_notices_flow
  BEFORE UPDATE OR DELETE ON transfer_notices
  FOR EACH ROW EXECUTE FUNCTION transfer_notices_flow();
--> statement-breakpoint
CREATE TRIGGER transfer_notices_no_truncate
  BEFORE TRUNCATE ON transfer_notices
  FOR EACH STATEMENT EXECUTE FUNCTION transfer_notices_flow();
