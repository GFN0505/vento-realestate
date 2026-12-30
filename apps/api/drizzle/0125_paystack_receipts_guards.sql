-- Finance slice 12 PR 1 (plan §3 "0125"; decision 0089): the guards on Paystack money. As 0121:
-- the app connects as the table owner, so triggers, not grants, keep these; every function pins
-- its search_path (0057's rule) and raises check_violation naming itself in CONSTRAINT, with
-- DETAIL saying which rule. The services check first under the same locks, so these only stop a
-- raw write or a forgotten path. The two new tables are empty.

-- 1. receipts_into_gateway (0119), as slice 11 promised: a receipt goes into a gateway only when it
--    is Paystack's own, naming a transaction that was receipted. A receipt naming a transaction
--    can't go into a bank account (receipts_paystack_transaction_fk: the transaction's account is
--    its gateway). People still record into bank accounts only; an opening names no account.
CREATE OR REPLACE FUNCTION receipts_into_gateway() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.collection_account_id IS NOT NULL
    AND NOT collection_account_is_bank(NEW.organization_id, NEW.collection_account_id)
    AND (NEW.paystack_transaction_id IS NULL OR NOT EXISTS (SELECT 1 FROM paystack_transactions t
      WHERE t.organization_id = NEW.organization_id AND t.id = NEW.paystack_transaction_id
        AND t.outcome::text = 'receipted'))
  THEN
    RAISE EXCEPTION 'a receipt goes into a gateway only from its own Paystack transaction'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_into_gateway',
        DETAIL = 'account_unavailable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 2. paystack_transactions_kept: what Paystack confirmed is never changed or removed. Slice 13
--    re-creates this to let its settlement columns be set once.
CREATE FUNCTION paystack_transactions_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'a Paystack transaction is kept as it was verified'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_transactions_kept',
      DETAIL = lower(TG_OP);
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_transactions_kept
  BEFORE UPDATE OR DELETE ON paystack_transactions
  FOR EACH ROW EXECUTE FUNCTION paystack_transactions_kept();
--> statement-breakpoint
CREATE TRIGGER paystack_transactions_no_truncate
  BEFORE TRUNCATE ON paystack_transactions
  FOR EACH STATEMENT EXECUTE FUNCTION paystack_no_truncate();
--> statement-breakpoint

-- 3. unmatched_money_kept: a queue row is never removed, and in this slice only the NDPA scrub
--    changes it, once: the payer and narration to null as personal_data_scrubbed_at is set.
--    Slice 13 re-creates this for resolve and dismiss.
CREATE FUNCTION unmatched_money_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_free text[] := ARRAY['payer', 'narration', 'personal_data_scrubbed_at', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Unmatched money in is kept: a row is never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_kept', DETAIL = 'delete';
  END IF;
  IF (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free)
    OR ((NEW.payer IS DISTINCT FROM OLD.payer OR NEW.narration IS DISTINCT FROM OLD.narration
        OR NEW.personal_data_scrubbed_at IS DISTINCT FROM OLD.personal_data_scrubbed_at)
      AND NOT (OLD.personal_data_scrubbed_at IS NULL AND NEW.personal_data_scrubbed_at IS NOT NULL
        AND NEW.payer IS NULL AND NEW.narration IS NULL))
  THEN
    RAISE EXCEPTION 'Unmatched money in changes only by the buyer''s details being removed, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_kept', DETAIL = 'update';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER unmatched_money_kept
  BEFORE UPDATE OR DELETE ON unmatched_money
  FOR EACH ROW EXECUTE FUNCTION unmatched_money_kept();
--> statement-breakpoint
CREATE TRIGGER unmatched_money_no_truncate
  BEFORE TRUNCATE ON unmatched_money
  FOR EACH STATEMENT EXECUTE FUNCTION paystack_no_truncate();
--> statement-breakpoint

-- 4. provider_events_flow: how an event is processed (plan §2 "Lifecycle"). received and failed
--    move to verified, queued, ignored or failed (or stay, as a claim counts a try); verified,
--    queued and ignored are final, with processed_at set, and their processing fields never move
--    again (the NDPA scrub of the payload stays allowed: 0121's provider_events_kept governs it).
--    attempts only grows, except Try again: a given-up failed event back to 0, still failed.
CREATE FUNCTION provider_events_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_final constant text[] := ARRAY['verified', 'queued', 'ignored'];
BEGIN
  IF OLD.status::text = ANY (v_final) THEN
    IF NEW.status IS DISTINCT FROM OLD.status OR NEW.attempts IS DISTINCT FROM OLD.attempts
      OR NEW.next_attempt_at IS DISTINCT FROM OLD.next_attempt_at
      OR NEW.processed_at IS DISTINCT FROM OLD.processed_at
      OR NEW.error IS DISTINCT FROM OLD.error
    THEN
      RAISE EXCEPTION 'a processed provider event stays as it was processed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'provider_events_flow', DETAIL = 'final';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
    AND NEW.status::text NOT IN ('verified', 'queued', 'ignored', 'failed')
  THEN
    RAISE EXCEPTION 'a provider event can''t move from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'provider_events_flow', DETAIL = 'status';
  END IF;
  IF NEW.status::text = ANY (v_final) AND NEW.processed_at IS NULL THEN
    RAISE EXCEPTION 'a processed provider event says when'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'provider_events_flow',
        DETAIL = 'processed_at';
  END IF;
  IF NEW.attempts < OLD.attempts
    AND NOT (NEW.attempts = 0 AND OLD.status::text = 'failed' AND NEW.status::text = 'failed')
  THEN
    RAISE EXCEPTION 'a provider event''s tries only count up, or start again from failed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'provider_events_flow', DETAIL = 'attempts';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER provider_events_flow
  BEFORE UPDATE ON provider_events
  FOR EACH ROW EXECUTE FUNCTION provider_events_flow();
--> statement-breakpoint

-- 5. The new source posts `received` (0124 added and committed `unmatched_money`). Re-added NOT
--    VALID and then validated, as 0115: ACCESS EXCLUSIVE on journal_entries until the migrator
--    commits, the validating scan included. Pre-deploy: `select count(*) from journal_entries`.
--    Same text as the schema's.
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_event" CHECK (("journal_entries"."source_type"::text, "journal_entries"."event"::text) in (('receipt', 'recorded'), ('receipt', 'reversed'), ('receipt', 'reversed_covered'), ('refund', 'due'), ('refund_payment', 'paid'), ('grn', 'received'), ('grn', 'reversed'), ('grn', 'reversed_covered'), ('opening_position', 'imported'), ('opening_position', 'undone'), ('opening_position', 'undone_covered'), ('opening_balance', 'posted'), ('manual_journal', 'posted'), ('manual_journal', 'reversed'), ('fx_revaluation', 'posted'), ('opening_revaluation', 'posted'), ('vendor_bill', 'recorded'), ('vendor_bill', 'voided'), ('bill_payment', 'paid'), ('bill_payment', 'reversed'), ('wht_remittance', 'paid'), ('wht_remittance', 'reversed'), ('unmatched_money', 'received'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_source_event";
