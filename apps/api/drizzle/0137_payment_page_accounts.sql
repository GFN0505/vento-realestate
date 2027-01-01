CREATE TABLE "payment_page_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"accounts" jsonb NOT NULL,
	"accounts_hash" text NOT NULL,
	"first_shown_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_page_accounts_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "payment_page_accounts_set_unique" UNIQUE("organization_id","link_id","accounts_hash"),
	CONSTRAINT "payment_page_accounts_hash_shape" CHECK ("payment_page_accounts"."accounts_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "payment_page_accounts_accounts_shape" CHECK (jsonb_typeof("payment_page_accounts"."accounts" -> 'accounts') = 'array'
        and jsonb_array_length("payment_page_accounts"."accounts" -> 'accounts') > 0)
);
--> statement-breakpoint
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_org_id_entity_unique" UNIQUE("organization_id","id","entity_id");--> statement-breakpoint
ALTER TABLE "payment_page_accounts" ADD CONSTRAINT "payment_page_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_page_accounts" ADD CONSTRAINT "payment_page_accounts_link_fk" FOREIGN KEY ("organization_id","link_id","entity_id") REFERENCES "public"."payment_links"("organization_id","id","entity_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_page_accounts" ADD CONSTRAINT "payment_page_accounts_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Three ways to get paid B2 (plan §6 M1, §3 rule 8; decision 0091): shown bank details are kept as
-- shown. As 0117: the app connects as the table owner, so a trigger, not a grant, refuses every
-- change and removal (and TRUNCATE); the function pins its search_path (0057) and raises
-- check_violation naming itself in CONSTRAINT. The page only ever inserts, `on conflict do nothing`.
CREATE FUNCTION payment_page_accounts_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'payment_page_accounts is append-only: the page adds a new set instead'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_page_accounts_append_only',
      DETAIL = lower(TG_OP);
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_page_accounts_append_only
  BEFORE UPDATE OR DELETE ON payment_page_accounts
  FOR EACH ROW EXECUTE FUNCTION payment_page_accounts_append_only();
--> statement-breakpoint
CREATE TRIGGER payment_page_accounts_no_truncate
  BEFORE TRUNCATE ON payment_page_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION payment_page_accounts_append_only();
--> statement-breakpoint
-- Undo import (decision 0048) and payment links: since B2 every sale that takes money gets a link
-- the first time a statement, reminder or the sale page asks, so an imported sale may have one
-- before it's undone. As 0072's exception: a link may be deleted only while its sale's import is
-- being undone in this transaction (import_undoing). Undo refuses first when the link was used (a
-- checkout started, or the page shown: their own rows also keep it). Everything else as 0127.
CREATE OR REPLACE FUNCTION payment_links_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_free text[] := ARRAY['token_ciphertext', 'token_key_id', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM subscriptions s
      WHERE s.organization_id = OLD.organization_id AND s.id = OLD.subscription_id
        AND import_undoing(s.organization_id, s.import_job_id))
    THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'a payment link is kept: it is never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_links_kept', DETAIL = 'delete';
  END IF;
  IF (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free)
    OR ((NEW.token_ciphertext IS DISTINCT FROM OLD.token_ciphertext)
      <> (NEW.token_key_id IS DISTINCT FROM OLD.token_key_id))
  THEN
    RAISE EXCEPTION 'a payment link changes only by re-sealing its token under a new key'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_links_kept', DETAIL = 'update';
  END IF;
  RETURN NEW;
END;
$$;
