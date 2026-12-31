-- Finance slice 13 PR 1 (plan §3 "0129"; decision 0092): the guards on Paystack settlements. As
-- 0121, 0125 and 0127: the app connects as the table owner, so triggers, not grants, keep these;
-- every function pins its search_path (0057's rule) and raises check_violation naming itself in
-- CONSTRAINT, with DETAIL saying which rule. The services check first under the same locks, so
-- these only stop a raw write or a forgotten path. paystack_settlements is new and empty;
-- paystack_transactions is small while finance.paystack is internal.

-- 1. paystack_transactions_kept (0125), as slice 12 promised: what Paystack confirmed is never
--    changed or removed, except that the settlement which paid it out is set once (null to a
--    value), and its fee, when Verify gave none, is filled once in the same write (fees only ever
--    come with a settlement). Nothing else moves; a delete is refused.
CREATE OR REPLACE FUNCTION paystack_transactions_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_free text[] := ARRAY['settlement_id', 'fees', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a Paystack transaction is kept as it was verified'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_transactions_kept',
        DETAIL = 'delete';
  END IF;
  IF (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free) THEN
    RAISE EXCEPTION 'a Paystack transaction is kept as it was verified'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_transactions_kept',
        DETAIL = 'update';
  END IF;
  IF NEW.settlement_id IS DISTINCT FROM OLD.settlement_id AND OLD.settlement_id IS NOT NULL THEN
    RAISE EXCEPTION 'a Paystack transaction is paid out by one settlement, set once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_transactions_kept',
        DETAIL = 'settlement';
  END IF;
  IF NEW.fees IS DISTINCT FROM OLD.fees
    AND (OLD.fees IS NOT NULL OR OLD.settlement_id IS NOT NULL OR NEW.settlement_id IS NULL)
  THEN
    RAISE EXCEPTION 'a Paystack fee is filled once, by the settlement that paid it out'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_transactions_kept',
        DETAIL = 'fees';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 2. paystack_settlement_link: the settlement a transaction names is the same company's (the
--    composite foreign key), of the same Paystack account (lineage) and mode, so a test payout
--    never settles a live payment and one account's payout never claims another's. On insert too:
--    a payment confirmed after its settlement was stored is linked as it is written (settle.ts).
CREATE FUNCTION paystack_settlement_link() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.settlement_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM paystack_settlements s
    WHERE s.organization_id = NEW.organization_id AND s.entity_id = NEW.entity_id
      AND s.id = NEW.settlement_id AND s.account_ref = NEW.account_ref AND s.mode = NEW.mode
      AND s.gateway_account_id = NEW.gateway_account_id)
  THEN
    RAISE EXCEPTION 'a Paystack transaction is paid out by a settlement of its own Paystack account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_settlement_link',
        DETAIL = 'lineage';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_settlement_link
  BEFORE INSERT OR UPDATE OF settlement_id ON paystack_transactions
  FOR EACH ROW EXECUTE FUNCTION paystack_settlement_link();
--> statement-breakpoint

-- 3. paystack_settlements_kept: a stored settlement is what Paystack paid and how it compared,
--    for good. Only Mark explained is added, once (the note, who and when together, never on one
--    that agrees: the table's check). A delete or truncate is refused.
CREATE FUNCTION paystack_settlements_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_free text[] := ARRAY['explained_note', 'explained_by_user_id', 'explained_at', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a Paystack settlement is kept: it is never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_settlements_kept',
        DETAIL = 'delete';
  END IF;
  IF (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free) THEN
    RAISE EXCEPTION 'a Paystack settlement is kept as it was read'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_settlements_kept',
        DETAIL = 'update';
  END IF;
  IF OLD.explained_at IS NOT NULL AND (NEW.explained_note IS DISTINCT FROM OLD.explained_note
    OR NEW.explained_by_user_id IS DISTINCT FROM OLD.explained_by_user_id
    OR NEW.explained_at IS DISTINCT FROM OLD.explained_at)
  THEN
    RAISE EXCEPTION 'a Paystack settlement is explained once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_settlements_kept',
        DETAIL = 'explained';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_settlements_kept
  BEFORE UPDATE OR DELETE ON paystack_settlements
  FOR EACH ROW EXECUTE FUNCTION paystack_settlements_kept();
--> statement-breakpoint
CREATE TRIGGER paystack_settlements_no_truncate
  BEFORE TRUNCATE ON paystack_settlements
  FOR EACH STATEMENT EXECUTE FUNCTION paystack_no_truncate();
--> statement-breakpoint

-- 4. paystack_settlement_references_kept: what a stored settlement listed is kept with it, never
--    changed or removed.
CREATE FUNCTION paystack_settlement_references_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'a Paystack settlement''s payments are kept as it listed them'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_settlement_references_kept',
      DETAIL = lower(TG_OP);
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_settlement_references_kept
  BEFORE UPDATE OR DELETE ON paystack_settlement_references
  FOR EACH ROW EXECUTE FUNCTION paystack_settlement_references_kept();
--> statement-breakpoint
CREATE TRIGGER paystack_settlement_references_no_truncate
  BEFORE TRUNCATE ON paystack_settlement_references
  FOR EACH STATEMENT EXECUTE FUNCTION paystack_no_truncate();
--> statement-breakpoint

-- 5. opening_balance_lines_draft (0093), with one change (owner, slice 13 Q1): Paystack's
--    unsettled balance at the books' start is typed on the company's own Paystack clearing child
--    (an 1180 child whose bank account is a gateway of the same company), so clearing agrees from
--    the start. Every other control account is still refused; the rest is 0093's body unchanged.
CREATE OR REPLACE FUNCTION opening_balance_lines_draft() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_status text;
  acct record;
  v_off timestamptz;
  r record;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'opening balance lines are never truncated'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'kept';
  END IF;
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.organization_id <> OLD.organization_id
    OR NEW.entity_id <> OLD.entity_id OR NEW.opening_id <> OLD.opening_id)
  THEN
    RAISE EXCEPTION 'an opening line stays in its round'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'identity';
  END IF;
  SELECT o.status::text INTO v_status FROM opening_balances o
    WHERE o.organization_id = r.organization_id AND o.id = r.opening_id
    FOR SHARE;
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'opening lines change only while their round is a draft'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'not_draft';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  SELECT a.is_control OR coalesce(p.is_control, false) AS control, a.archived_at, a.currency,
    a.entity_id, a.collection_account_id, a.required_dimensions,
    EXISTS (SELECT 1 FROM collection_accounts g
      WHERE g.organization_id = a.organization_id AND g.id = a.collection_account_id
        AND g.kind = 'gateway' AND g.entity_id = NEW.entity_id) AS gateway
    INTO acct
    FROM ledger_accounts a
    LEFT JOIN ledger_accounts p ON p.organization_id = a.organization_id AND p.id = a.parent_id
    WHERE a.organization_id = NEW.organization_id AND a.id = NEW.account_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF acct.control AND NOT acct.gateway THEN
    RAISE EXCEPTION 'a control account is posted by Vento Real Estate, never typed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'control_account';
  END IF;
  SELECT c.switched_off_at INTO v_off FROM ledger_account_companies c
    WHERE c.organization_id = NEW.organization_id AND c.entity_id = NEW.entity_id
      AND c.account_id = NEW.account_id;
  IF acct.archived_at IS NOT NULL OR v_off IS NOT NULL
    OR (acct.collection_account_id IS NOT NULL AND acct.entity_id <> NEW.entity_id)
  THEN
    RAISE EXCEPTION 'this account is archived, switched off or another company''s'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'account_off';
  END IF;
  IF NEW.currency <> coalesce(acct.currency, 'NGN') THEN
    RAISE EXCEPTION 'an opening line is in its account''s currency'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'currency';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(acct.required_dimensions) d
    WHERE CASE d::text
      WHEN 'project' THEN NEW.project_id IS NULL
      WHEN 'counterparty_entity' THEN NEW.counterparty_entity_id IS NULL
      WHEN 'bank_account' THEN acct.collection_account_id IS NULL
      ELSE true
    END)
  THEN
    RAISE EXCEPTION 'this account needs a dimension the line doesn''t have'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'dimension';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 6. The new sources post `fee` and `settled` (0128 added the enum values). Re-added NOT VALID and
--    then validated, as 0115 and 0125: ACCESS EXCLUSIVE on journal_entries until the migrator
--    commits, the validating scan included. Pre-deploy: `select count(*) from journal_entries`.
--    Same text as the schema's.
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_event" CHECK (("journal_entries"."source_type"::text, "journal_entries"."event"::text) in (('receipt', 'recorded'), ('receipt', 'reversed'), ('receipt', 'reversed_covered'), ('refund', 'due'), ('refund_payment', 'paid'), ('grn', 'received'), ('grn', 'reversed'), ('grn', 'reversed_covered'), ('opening_position', 'imported'), ('opening_position', 'undone'), ('opening_position', 'undone_covered'), ('opening_balance', 'posted'), ('manual_journal', 'posted'), ('manual_journal', 'reversed'), ('fx_revaluation', 'posted'), ('opening_revaluation', 'posted'), ('vendor_bill', 'recorded'), ('vendor_bill', 'voided'), ('bill_payment', 'paid'), ('bill_payment', 'reversed'), ('wht_remittance', 'paid'), ('wht_remittance', 'reversed'), ('unmatched_money', 'received'), ('paystack_transaction', 'fee'), ('paystack_settlement', 'settled'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_source_event";
