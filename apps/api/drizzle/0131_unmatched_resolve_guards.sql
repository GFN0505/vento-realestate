-- Finance slice 13 PR 2 (plan §3 "0131"; decision 0093): the guards on resolving Unmatched money
-- in. As 0125 and 0129: the app connects as the table owner, so triggers, not grants, keep these;
-- every function pins its search_path (0057's rule) and raises check_violation naming itself in
-- CONSTRAINT, with DETAIL saying which rule. The services check first under the same locks (the
-- sale, then the row FOR UPDATE), so these only stop a raw write or a forgotten path.

-- 1. receipts_into_gateway (0125): a receipt goes into a gateway only from its own Paystack
--    transaction, and either Paystack receipted it, or a person matched it from Unmatched money in
--    (the row names the same transaction: receipts_unmatched_money_fk).
CREATE OR REPLACE FUNCTION receipts_into_gateway() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.collection_account_id IS NOT NULL
    AND NOT collection_account_is_bank(NEW.organization_id, NEW.collection_account_id)
    AND (NEW.paystack_transaction_id IS NULL
      OR (NEW.unmatched_money_id IS NULL AND NOT EXISTS (SELECT 1 FROM paystack_transactions t
        WHERE t.organization_id = NEW.organization_id AND t.id = NEW.paystack_transaction_id
          AND t.outcome::text = 'receipted')))
  THEN
    RAISE EXCEPTION 'a receipt goes into a gateway only from its own Paystack transaction'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_into_gateway',
        DETAIL = 'account_unavailable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 2. receipts_one_match: a queue row is matched by one receipt at a time. A new matched receipt
--    needs its row open and no other receipt on the row that hasn't been reversed.
CREATE FUNCTION receipts_one_match() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM unmatched_money u
      WHERE u.organization_id = NEW.organization_id AND u.id = NEW.unmatched_money_id
        AND u.status::text = 'open')
    OR EXISTS (SELECT 1 FROM receipts r
      WHERE r.organization_id = NEW.organization_id
        AND r.unmatched_money_id = NEW.unmatched_money_id
        AND NOT EXISTS (SELECT 1 FROM receipt_reversals v
          WHERE v.organization_id = r.organization_id AND v.receipt_id = r.id))
  THEN
    RAISE EXCEPTION 'Unmatched money in is matched by one receipt at a time, from an open row'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_one_match', DETAIL = 'matched';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER receipts_one_match
  BEFORE INSERT ON receipts
  FOR EACH ROW
  WHEN (NEW.unmatched_money_id IS NOT NULL)
  EXECUTE FUNCTION receipts_one_match();
--> statement-breakpoint

-- 3. receipts_match_kept: where a receipt's money came from never changes (receipts_flow, 0072,
--    predates both columns).
CREATE FUNCTION receipts_match_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.unmatched_money_id IS DISTINCT FROM OLD.unmatched_money_id
    OR NEW.paystack_transaction_id IS DISTINCT FROM OLD.paystack_transaction_id
  THEN
    RAISE EXCEPTION 'a receipt keeps the Paystack money it came from'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_match_kept', DETAIL = 'update';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER receipts_match_kept
  BEFORE UPDATE ON receipts
  FOR EACH ROW EXECUTE FUNCTION receipts_match_kept();
--> statement-breakpoint

-- 4. unmatched_money_born: a row starts open with nothing resolved, closed or left, and a row
--    made by a reversal (owner, 31 Dec 2026) names a receipt reversed for a reason that sends
--    the money back to the queue (the wrong sale, the wrong amount, other: shared
--    REQUEUE_REVERSAL_REASONS). Recalled by the bank, recorded twice and AML review never do.
CREATE FUNCTION unmatched_money_born() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.status::text <> 'open' OR NEW.left_note IS NOT NULL THEN
    RAISE EXCEPTION 'Unmatched money in starts open, with no note'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_born', DETAIL = 'status';
  END IF;
  IF NEW.reversed_receipt_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM receipt_reversals v
    WHERE v.organization_id = NEW.organization_id AND v.receipt_id = NEW.reversed_receipt_id
      AND v.reason::text IN ('wrong_subscription', 'wrong_amount', 'other'))
  THEN
    RAISE EXCEPTION 'Unmatched money in takes a receipt''s money back only once it is reversed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_born',
        DETAIL = 'reversed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER unmatched_money_born
  BEFORE INSERT ON unmatched_money
  FOR EACH ROW EXECUTE FUNCTION unmatched_money_born();
--> statement-breakpoint

-- 5. unmatched_money_kept (0125), as slice 12 promised. A row is never removed, and changes only:
--    - by the NDPA scrub, once (the payer and narration to null as personal_data_scrubbed_at is
--      set), in any status;
--    - open → resolved (Match and issue receipt, with its columns: unmatched_money_status);
--    - resolved → open, only once the resolved receipt has been reversed for a reason that sends
--      the money back to the queue (as 4), its columns cleared;
--    - open → dismissed (foreign money, refunded in Paystack);
--    - its Leave for later note, on an open row that stays open.
--    Every other column never changes.
CREATE OR REPLACE FUNCTION unmatched_money_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_scrub constant text[] := ARRAY['payer', 'narration', 'personal_data_scrubbed_at',
    'updated_at'];
  v_flow constant text[] := ARRAY['status', 'resolved_receipt_id', 'resolved_by_user_id',
    'resolved_at', 'resolved_digest', 'left_note', 'left_by_user_id', 'left_at', 'closed_note', 'closed_by_user_id',
    'closed_at'];
  was text;
  now_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Unmatched money in is kept: a row is never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_kept', DETAIL = 'delete';
  END IF;
  was := OLD.status::text;
  now_status := NEW.status::text;
  IF (to_jsonb(NEW) - v_scrub - v_flow) IS DISTINCT FROM (to_jsonb(OLD) - v_scrub - v_flow) THEN
    RAISE EXCEPTION 'Unmatched money in keeps the money Paystack confirmed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_kept', DETAIL = 'update';
  END IF;
  IF (NEW.payer IS DISTINCT FROM OLD.payer OR NEW.narration IS DISTINCT FROM OLD.narration
      OR NEW.personal_data_scrubbed_at IS DISTINCT FROM OLD.personal_data_scrubbed_at)
    AND NOT (OLD.personal_data_scrubbed_at IS NULL AND NEW.personal_data_scrubbed_at IS NOT NULL
      AND NEW.payer IS NULL AND NEW.narration IS NULL)
  THEN
    RAISE EXCEPTION 'Unmatched money in loses the buyer''s details only by the scrub, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_kept', DETAIL = 'update';
  END IF;
  IF was = now_status THEN
    IF NEW.resolved_receipt_id IS DISTINCT FROM OLD.resolved_receipt_id
      OR NEW.resolved_by_user_id IS DISTINCT FROM OLD.resolved_by_user_id
      OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
      OR NEW.resolved_digest IS DISTINCT FROM OLD.resolved_digest
      OR NEW.closed_note IS DISTINCT FROM OLD.closed_note
      OR NEW.closed_by_user_id IS DISTINCT FROM OLD.closed_by_user_id
      OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
    THEN
      RAISE EXCEPTION 'Unmatched money in is matched or closed only as its status moves'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_kept',
          DETAIL = 'status';
    END IF;
  ELSIF was = 'resolved' AND now_status = 'open' THEN
    IF NOT EXISTS (SELECT 1 FROM receipt_reversals v
      WHERE v.organization_id = OLD.organization_id AND v.receipt_id = OLD.resolved_receipt_id
        AND v.reason::text IN ('wrong_subscription', 'wrong_amount', 'other'))
    THEN
      RAISE EXCEPTION 'Unmatched money in opens again only when its receipt is reversed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_kept',
          DETAIL = 'reopen';
    END IF;
  ELSIF NOT (was = 'open' AND now_status IN ('resolved', 'dismissed')) THEN
    RAISE EXCEPTION 'Unmatched money in can''t move from % to %', was, now_status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_kept', DETAIL = 'status';
  END IF;
  IF (NEW.left_note IS DISTINCT FROM OLD.left_note
      OR NEW.left_by_user_id IS DISTINCT FROM OLD.left_by_user_id
      OR NEW.left_at IS DISTINCT FROM OLD.left_at)
    AND NOT (was = 'open' AND now_status = 'open' AND NEW.left_note IS NOT NULL)
  THEN
    RAISE EXCEPTION 'Leave for later notes an open row only'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_kept', DETAIL = 'left';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 6. A Paystack receipt's reversal can post `reversed_to_suspense` or `reversed_to_gateway`
--    (0130 added both, in this same transaction: the check compares text, so it may name them).
--    Re-added NOT VALID and then validated as 0125 and 0129 do; in one transaction that saves no
--    lock time, and the scan is of journal_entries. Pre-deploy: `select count(*) from
--    journal_entries`. Same text as the schema's.
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_event" CHECK (("journal_entries"."source_type"::text, "journal_entries"."event"::text) in (('receipt', 'recorded'), ('receipt', 'reversed'), ('receipt', 'reversed_covered'), ('receipt', 'reversed_to_suspense'), ('receipt', 'reversed_to_gateway'), ('refund', 'due'), ('refund_payment', 'paid'), ('grn', 'received'), ('grn', 'reversed'), ('grn', 'reversed_covered'), ('opening_position', 'imported'), ('opening_position', 'undone'), ('opening_position', 'undone_covered'), ('opening_balance', 'posted'), ('manual_journal', 'posted'), ('manual_journal', 'reversed'), ('fx_revaluation', 'posted'), ('opening_revaluation', 'posted'), ('vendor_bill', 'recorded'), ('vendor_bill', 'voided'), ('bill_payment', 'paid'), ('bill_payment', 'reversed'), ('wht_remittance', 'paid'), ('wht_remittance', 'reversed'), ('unmatched_money', 'received'), ('paystack_transaction', 'fee'), ('paystack_settlement', 'settled'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint

-- 7. A record is reversed once, under any reversal event (shared REVERSAL_EVENTS): the two
--    one-reversal unique indexes gain the slice 13 events. An index predicate can't cast an enum
--    to text (not immutable), and can't name an enum value added in this same transaction, so it
--    calls ledger_event_is_reversal, immutable because an event's name never changes. Rebuilt in
--    the migration's transaction (journal_entries and posting_links are written only by posting,
--    which waits). The schema names the same function (ledger.ts).
CREATE FUNCTION ledger_event_is_reversal(e ledger_event) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT e::text IN ('reversed', 'reversed_covered', 'reversed_to_suspense', 'reversed_to_gateway')
$$;
--> statement-breakpoint
DROP INDEX "journal_entries_one_reversal";
--> statement-breakpoint
DROP INDEX "posting_links_one_reversal";
--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_one_reversal" ON "journal_entries" USING btree ("organization_id","source_type","source_id") WHERE ledger_event_is_reversal("journal_entries"."event");
--> statement-breakpoint
CREATE UNIQUE INDEX "posting_links_one_reversal" ON "posting_links" USING btree ("organization_id","source_type","source_id") WHERE ledger_event_is_reversal("posting_links"."event");
