-- Three ways to get paid B3b (plan §6 M2, §4 "The file"; decisions 0047, 0091, 0097): Paid twice?
-- checks, and the buyer's bank receipt on "I've sent it".
-- - `paid_twice_checks` is new. Its trigger refuses a delete or truncate, and any update but the
--   one move open → checked (outcome, note, who and when set together; nothing else changes).
-- - `file_purpose` gains `transfer_proof`, held in `review/` like an application's documents
--   (0047): attached, with no uploader, deletable once released. It is compared as text below
--   (a new enum value can't be used as one in the migration that adds it, as 0065). The three
--   files checks are re-added NOT VALID then validated, and files' two guard functions learn it:
--   a released proof may be deleted, and it is released only once no notice points at it.
-- - `transfer_notices.file_id` (nullable, so no rewrite), and transfer_notices_flow (0138's,
--   replaced word for word but for the file): a file is set once while the notice waits, and
--   cleared only once it is closed (the 90-day deletion), never in a move.
-- Locks: paid_twice_checks is new; transfer_notices has days of rows; files is scanned once per
-- validated check. Pre-deploy: `select count(*) from files`.
CREATE TYPE "public"."paid_twice_outcome" AS ENUM('two_payments', 'same_money', 'other');--> statement-breakpoint
CREATE TYPE "public"."paid_twice_status" AS ENUM('open', 'checked');--> statement-breakpoint
ALTER TYPE "public"."file_purpose" ADD VALUE 'transfer_proof';--> statement-breakpoint
CREATE TABLE "paid_twice_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"first_receipt_id" uuid NOT NULL,
	"second_receipt_id" uuid,
	"transfer_notice_id" uuid,
	"status" "paid_twice_status" DEFAULT 'open' NOT NULL,
	"outcome" "paid_twice_outcome",
	"note" text,
	"checked_by_user_id" uuid,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paid_twice_checks_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "paid_twice_checks_one_other" CHECK (("paid_twice_checks"."second_receipt_id" is null) <> ("paid_twice_checks"."transfer_notice_id" is null)),
	CONSTRAINT "paid_twice_checks_two_receipts" CHECK ("paid_twice_checks"."second_receipt_id" is null or "paid_twice_checks"."second_receipt_id" <> "paid_twice_checks"."first_receipt_id"),
	CONSTRAINT "paid_twice_checks_amount_positive" CHECK ("paid_twice_checks"."amount" > 0),
	CONSTRAINT "paid_twice_checks_checked" CHECK (("paid_twice_checks"."status" = 'checked') = ("paid_twice_checks"."outcome" is not null)
        and ("paid_twice_checks"."outcome" is null) = ("paid_twice_checks"."checked_by_user_id" is null)
        and ("paid_twice_checks"."outcome" is null) = ("paid_twice_checks"."checked_at" is null)),
	CONSTRAINT "paid_twice_checks_note" CHECK (("paid_twice_checks"."note" is null or char_length(btrim("paid_twice_checks"."note")) between 3 and 300)
        and ("paid_twice_checks"."outcome" is distinct from 'other' or "paid_twice_checks"."note" is not null))
);
--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_attached_ready";--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_object_key_layout";--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_uploader_or_application";--> statement-breakpoint
ALTER TABLE "transfer_notices" ADD COLUMN "file_id" uuid;--> statement-breakpoint
ALTER TABLE "transfer_notices" ADD CONSTRAINT "transfer_notices_org_id_sale_unique" UNIQUE("organization_id","id","subscription_id");--> statement-breakpoint
ALTER TABLE "paid_twice_checks" ADD CONSTRAINT "paid_twice_checks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_twice_checks" ADD CONSTRAINT "paid_twice_checks_checked_by_user_id_users_id_fk" FOREIGN KEY ("checked_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_twice_checks" ADD CONSTRAINT "paid_twice_checks_sale_fk" FOREIGN KEY ("organization_id","subscription_id","entity_id") REFERENCES "public"."subscriptions"("organization_id","id","entity_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_twice_checks" ADD CONSTRAINT "paid_twice_checks_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_twice_checks" ADD CONSTRAINT "paid_twice_checks_first_fk" FOREIGN KEY ("organization_id","first_receipt_id","subscription_id","currency") REFERENCES "public"."receipts"("organization_id","id","subscription_id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_twice_checks" ADD CONSTRAINT "paid_twice_checks_second_fk" FOREIGN KEY ("organization_id","second_receipt_id","subscription_id","currency") REFERENCES "public"."receipts"("organization_id","id","subscription_id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_twice_checks" ADD CONSTRAINT "paid_twice_checks_notice_fk" FOREIGN KEY ("organization_id","transfer_notice_id","subscription_id") REFERENCES "public"."transfer_notices"("organization_id","id","subscription_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "paid_twice_checks_receipt_pair_unique" ON "paid_twice_checks" USING btree ("organization_id","first_receipt_id","second_receipt_id") WHERE "paid_twice_checks"."second_receipt_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "paid_twice_checks_notice_pair_unique" ON "paid_twice_checks" USING btree ("organization_id","first_receipt_id","transfer_notice_id") WHERE "paid_twice_checks"."transfer_notice_id" is not null;--> statement-breakpoint
CREATE INDEX "paid_twice_checks_list_idx" ON "paid_twice_checks" USING btree ("organization_id","entity_id","status","created_at");--> statement-breakpoint
CREATE INDEX "paid_twice_checks_sale_idx" ON "paid_twice_checks" USING btree ("organization_id","subscription_id");--> statement-breakpoint
CREATE INDEX "paid_twice_checks_second_idx" ON "paid_twice_checks" USING btree ("organization_id","second_receipt_id") WHERE "paid_twice_checks"."second_receipt_id" is not null;--> statement-breakpoint
CREATE INDEX "paid_twice_checks_notice_idx" ON "paid_twice_checks" USING btree ("organization_id","transfer_notice_id") WHERE "paid_twice_checks"."transfer_notice_id" is not null;--> statement-breakpoint
CREATE INDEX "paid_twice_checks_checked_by_idx" ON "paid_twice_checks" USING btree ("checked_by_user_id") WHERE "paid_twice_checks"."checked_by_user_id" is not null;--> statement-breakpoint
ALTER TABLE "transfer_notices" ADD CONSTRAINT "transfer_notices_file_fk" FOREIGN KEY ("organization_id","file_id") REFERENCES "public"."files"("organization_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_notices_file_unique" ON "transfer_notices" USING btree ("organization_id","file_id") WHERE "transfer_notices"."file_id" is not null;--> statement-breakpoint
CREATE INDEX "transfer_notices_file_closed_idx" ON "transfer_notices" USING btree ("closed_at") WHERE "transfer_notices"."file_id" is not null and "transfer_notices"."status" <> 'waiting';--> statement-breakpoint
CREATE INDEX "transfer_notices_file_waiting_idx" ON "transfer_notices" USING btree ("created_at") WHERE "transfer_notices"."file_id" is not null and "transfer_notices"."status" = 'waiting';--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_attached_ready" CHECK ("files"."attached_at" is null or "files"."status" = 'ready' or ("files"."status" = 'deleting' and "files"."purpose"::text in ('application_document', 'transfer_proof')) or "files"."status"::text = 'copying') NOT VALID;--> statement-breakpoint
ALTER TABLE "files" VALIDATE CONSTRAINT "files_attached_ready";--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_object_key_layout" CHECK ("files"."object_key" = case when "files"."attached_at" is null then 'incoming/' when "files"."purpose"::text in ('application_document', 'transfer_proof') then 'review/' else 'kept/' end || 'org/' || "files"."organization_id" || '/' || "files"."id") NOT VALID;--> statement-breakpoint
ALTER TABLE "files" VALIDATE CONSTRAINT "files_object_key_layout";--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_uploader_or_application" CHECK ("files"."uploaded_by_user_id" is not null or "files"."purpose"::text in ('application_document', 'receipt_pdf', 'transfer_proof')) NOT VALID;--> statement-breakpoint
ALTER TABLE "files" VALIDATE CONSTRAINT "files_uploader_or_application";
--> statement-breakpoint
-- 0066's files_attached_kept, plus a released bank receipt (transfer_proof), which files sweep
-- removes as it removes an application's released documents.
CREATE OR REPLACE FUNCTION files_attached_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.attached_at IS NOT NULL
    AND NOT (OLD.purpose::text IN ('application_document', 'transfer_proof')
      AND OLD.status::text = 'deleting')
  THEN
    RAISE EXCEPTION 'a file attached to a record cannot be deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'files_attached_kept';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
-- 0070's files_ready_fixed, word for word but for two things: `held` covers transfer_proof, and a
-- held file is released only once no transfer notice points at it either (so the sweep never
-- deletes the object of a file a notice still names).
CREATE OR REPLACE FUNCTION files_ready_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  held boolean := OLD.purpose::text IN ('application_document', 'transfer_proof');
BEGIN
  -- Accept's kept copy (0069): what it copies never changes; `copying` is written only on insert
  -- and only settles to `ready`, with the type, hash and size it was recorded with.
  IF NEW.copied_from_file_id IS DISTINCT FROM OLD.copied_from_file_id
    OR (NEW.status::text = 'copying' AND OLD.status::text <> 'copying')
    OR (OLD.status::text = 'copying' AND (
      NEW.status::text NOT IN ('copying', 'ready')
      OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
      OR NEW.content_type IS DISTINCT FROM OLD.content_type
      OR NEW.sha256 IS DISTINCT FROM OLD.sha256
      OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
    ))
    -- A file held for review stays until its kept copy is made (never release a scan not kept).
    OR (held AND NEW.status::text = 'deleting' AND OLD.status::text <> 'deleting'
      AND EXISTS (SELECT 1 FROM files c
        WHERE c.organization_id = NEW.organization_id AND c.copied_from_file_id = NEW.id
          AND c.status::text = 'copying'))
  THEN
    RAISE EXCEPTION 'a kept copy settles once, and its file stays until it has'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'files_copy_settles';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.purpose IS DISTINCT FROM OLD.purpose
    OR NEW.uploaded_by_user_id IS DISTINCT FROM OLD.uploaded_by_user_id
    OR (NEW.object_key IS DISTINCT FROM OLD.object_key AND NOT (
      OLD.attached_at IS NULL AND NEW.attached_at IS NOT NULL
      AND OLD.object_key LIKE 'incoming/%' AND NEW.object_key LIKE 'kept/%'
    ))
    OR (OLD.status::text = 'ready' AND (
      NEW.status::text NOT IN ('ready', 'deleting')
      OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
      OR NEW.content_type IS DISTINCT FROM OLD.content_type
      OR NEW.sha256 IS DISTINCT FROM OLD.sha256
      OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
    ))
    OR (OLD.status::text = 'rejected' AND NEW.status::text NOT IN ('rejected', 'deleting'))
    OR (OLD.status::text = 'deleting' AND NEW.status IS DISTINCT FROM OLD.status)
    OR (NEW.status::text = 'deleting' AND NEW.attached_at IS NOT NULL AND NOT held)
    -- Released only once no application's details point at it (review L2), so the sweep never
    -- removes an object a waiting application still shows.
    OR (held AND NEW.status::text = 'deleting' AND OLD.status::text <> 'deleting'
      AND EXISTS (SELECT 1 FROM sales_application_details d
        WHERE d.organization_id = NEW.organization_id
          AND (d.id_scan_file_id = NEW.id OR d.cac_file_id = NEW.id)))
    -- B3b: nor while a transfer notice still names it.
    OR (held AND NEW.status::text = 'deleting' AND OLD.status::text <> 'deleting'
      AND EXISTS (SELECT 1 FROM transfer_notices n
        WHERE n.organization_id = NEW.organization_id AND n.file_id = NEW.id))
    OR (OLD.attached_at IS NOT NULL AND NEW.attached_at IS DISTINCT FROM OLD.attached_at)
    OR (OLD.incoming_deleted_at IS NOT NULL
      AND NEW.incoming_deleted_at IS DISTINCT FROM OLD.incoming_deleted_at)
  THEN
    RAISE EXCEPTION 'a checked file cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'files_ready_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- 0138's transfer_notices_flow, word for word but for the file: it may be set once, only while the
-- notice waits and stays waiting (the same press again adds it), and only to a `transfer_proof`
-- file; it is cleared only with the status unmoved, on a closed notice (the 90-day deletion) or
-- on one waiting over 180 days since it was made (PROOF_WAITING_KEPT_DAYS); never changed to
-- another file.
CREATE OR REPLACE FUNCTION transfer_notices_flow() RETURNS trigger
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
  IF NEW.file_id IS DISTINCT FROM OLD.file_id AND NOT (NEW.status = OLD.status AND (
      (OLD.file_id IS NULL AND OLD.status = 'waiting' AND EXISTS (SELECT 1 FROM files f
        WHERE f.organization_id = NEW.organization_id AND f.id = NEW.file_id
          AND f.purpose::text = 'transfer_proof'))
      OR (NEW.file_id IS NULL AND (OLD.status <> 'waiting'
        OR OLD.created_at < now() - interval '180 days')))) THEN
    RAISE EXCEPTION 'transfer_notices: a file is added while waiting and removed once closed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'transfer_notices_flow', DETAIL = 'file';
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
-- A Paid twice? check: never removed; the only change is open → checked with what Finance found.
CREATE FUNCTION paid_twice_checks_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'paid_twice_checks are never removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paid_twice_checks_flow', DETAIL = lower(TG_OP);
  END IF;
  IF (NEW.organization_id, NEW.entity_id, NEW.subscription_id, NEW.currency, NEW.amount,
      NEW.first_receipt_id, NEW.second_receipt_id, NEW.transfer_notice_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.organization_id, OLD.entity_id, OLD.subscription_id, OLD.currency, OLD.amount,
      OLD.first_receipt_id, OLD.second_receipt_id, OLD.transfer_notice_id, OLD.created_at)
     OR NOT (OLD.status = 'open' AND NEW.status = 'checked') THEN
    RAISE EXCEPTION 'paid_twice_checks: only open → checked, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paid_twice_checks_flow', DETAIL = 'status';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paid_twice_checks_flow
  BEFORE UPDATE OR DELETE ON paid_twice_checks
  FOR EACH ROW EXECUTE FUNCTION paid_twice_checks_flow();
--> statement-breakpoint
CREATE TRIGGER paid_twice_checks_no_truncate
  BEFORE TRUNCATE ON paid_twice_checks
  FOR EACH STATEMENT EXECUTE FUNCTION paid_twice_checks_flow();
