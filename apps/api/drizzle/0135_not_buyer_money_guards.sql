-- Finance slice 14 PR 2 (plan §3 "0135"; decision 0095): the guards on Not buyer money. As 0133:
-- the app connects as the table owner, so triggers, not grants, keep these; every function pins
-- its search_path (0057's rule) and raises check_violation naming itself in CONSTRAINT, with
-- DETAIL saying which rule. The services check first under the same locks (the company's posting
-- lock, then the draft, then the row or line FOR UPDATE), so these only stop a raw write or a
-- forgotten path. New enum values (0134, same transaction) are compared as text only.

-- 1. A bank item posts `recorded` (0134 added the source). Re-added NOT VALID and then validated
--    as 0129 and 0131 do. Pre-deploy: `select count(*) from journal_entries`. Same text as the
--    schema's.
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_event" CHECK (("journal_entries"."source_type"::text, "journal_entries"."event"::text) in (('receipt', 'recorded'), ('receipt', 'reversed'), ('receipt', 'reversed_covered'), ('receipt', 'reversed_to_suspense'), ('receipt', 'reversed_to_gateway'), ('refund', 'due'), ('refund_payment', 'paid'), ('grn', 'received'), ('grn', 'reversed'), ('grn', 'reversed_covered'), ('opening_position', 'imported'), ('opening_position', 'undone'), ('opening_position', 'undone_covered'), ('opening_balance', 'posted'), ('manual_journal', 'posted'), ('manual_journal', 'reversed'), ('fx_revaluation', 'posted'), ('opening_revaluation', 'posted'), ('vendor_bill', 'recorded'), ('vendor_bill', 'voided'), ('bill_payment', 'paid'), ('bill_payment', 'reversed'), ('wht_remittance', 'paid'), ('wht_remittance', 'reversed'), ('unmatched_money', 'received'), ('paystack_transaction', 'fee'), ('paystack_settlement', 'settled'), ('bank_item', 'recorded'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint

-- 2. bank_statement_lines_born (0133), re-created: a line also starts with no bank item, rate or
--    clearing journal.
CREATE OR REPLACE FUNCTION bank_statement_lines_born() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.match IS NOT NULL OR NEW.left_note IS NOT NULL OR NEW.matched_digest IS NOT NULL
    OR NEW.posted_on IS NOT NULL OR NEW.reopened_at IS NOT NULL
    OR NEW.bank_item_kind IS NOT NULL OR NEW.fx_rate IS NOT NULL
    OR NEW.journal_draft_id IS NOT NULL
  THEN
    RAISE EXCEPTION 'a statement line starts unmatched'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_born',
        DETAIL = 'match';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 3. bank_statement_lines_kept (0133), re-created with Not buyer money:
--    - a bank item is final: its template fits the line's direction (interest received on money
--      in; bank charges and WHT deducted on money out), and its line is never unmatched;
--    - `journal` is set only when the draft that clears this line has posted, with a line on the
--      line's bank account for its amount (Dr for money in, Cr for money out), dated `posted_on`,
--      and goes back to unmatched only once that entry has a reversal;
--    - neither is set on a line on or before the books' start (it is inside the opening bank
--      balance, owner §13 Q2).
--    Everything 0133 kept is kept the same way.
CREATE OR REPLACE FUNCTION bank_statement_lines_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_changed boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.match IS NOT NULL
      OR current_setting('vento.statement_undo', true) IS DISTINCT FROM OLD.statement_id::text
      OR NOT EXISTS (SELECT 1 FROM bank_statements s
        JOIN import_jobs j ON j.organization_id = s.organization_id AND j.id = s.import_job_id
        WHERE s.organization_id = OLD.organization_id AND s.id = OLD.statement_id
          AND j.status::text = 'imported' AND j.undo_until > now())
    THEN
      RAISE EXCEPTION 'a statement line is removed only unmatched, by its statement''s Undo'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_kept',
          DETAIL = 'delete';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.collection_account_id IS DISTINCT FROM OLD.collection_account_id
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.statement_id IS DISTINCT FROM OLD.statement_id
    OR NEW.row_number IS DISTINCT FROM OLD.row_number
    OR NEW.line_on IS DISTINCT FROM OLD.line_on
    OR NEW.narration IS DISTINCT FROM OLD.narration
    OR NEW.reference IS DISTINCT FROM OLD.reference
    OR NEW.direction IS DISTINCT FROM OLD.direction
    OR NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.balance IS DISTINCT FROM OLD.balance
    OR NEW.line_key IS DISTINCT FROM OLD.line_key
    OR NEW.occurrence IS DISTINCT FROM OLD.occurrence
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a statement line keeps what the bank says'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_kept',
        DETAIL = 'bank';
  END IF;
  -- A reversal unmatching a line sets its proposal and reopened_at in the same write.
  IF NEW.match IS NOT NULL
    AND (NEW.proposal IS DISTINCT FROM OLD.proposal
      OR NEW.proposed_receipt_id IS DISTINCT FROM OLD.proposed_receipt_id
      OR NEW.proposed_settlement_id IS DISTINCT FROM OLD.proposed_settlement_id
      OR NEW.proposed_subscription_id IS DISTINCT FROM OLD.proposed_subscription_id
      OR NEW.candidate_ids IS DISTINCT FROM OLD.candidate_ids
      OR NEW.proposal_note IS DISTINCT FROM OLD.proposal_note
      OR NEW.proposed_at IS DISTINCT FROM OLD.proposed_at
      OR NEW.left_note IS DISTINCT FROM OLD.left_note
      OR NEW.left_by_user_id IS DISTINCT FROM OLD.left_by_user_id
      OR NEW.left_at IS DISTINCT FROM OLD.left_at
      OR NEW.reopened_at IS DISTINCT FROM OLD.reopened_at)
  THEN
    RAISE EXCEPTION 'a statement line''s proposal and note change only while it is unmatched'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_kept',
        DETAIL = 'proposal';
  END IF;
  v_changed := NEW.match IS DISTINCT FROM OLD.match
    OR NEW.receipt_id IS DISTINCT FROM OLD.receipt_id
    OR NEW.paystack_settlement_id IS DISTINCT FROM OLD.paystack_settlement_id
    OR NEW.posted_on IS DISTINCT FROM OLD.posted_on
    OR NEW.matched_by_user_id IS DISTINCT FROM OLD.matched_by_user_id
    OR NEW.matched_at IS DISTINCT FROM OLD.matched_at
    OR NEW.matched_digest IS DISTINCT FROM OLD.matched_digest
    OR NEW.bank_item_kind IS DISTINCT FROM OLD.bank_item_kind
    OR NEW.fx_rate IS DISTINCT FROM OLD.fx_rate
    OR NEW.fx_rate_source IS DISTINCT FROM OLD.fx_rate_source
    OR NEW.fx_rate_date IS DISTINCT FROM OLD.fx_rate_date
    OR NEW.journal_draft_id IS DISTINCT FROM OLD.journal_draft_id;
  IF OLD.match IS NOT NULL AND v_changed THEN
    IF NOT (NEW.match IS NULL AND NEW.matched_digest IS NULL
        AND OLD.match::text IN ('receipt_linked', 'receipt_recorded')
        AND EXISTS (SELECT 1 FROM receipt_reversals v
          WHERE v.organization_id = OLD.organization_id AND v.receipt_id = OLD.receipt_id
            AND v.reason::text IN ('wrong_subscription', 'wrong_amount', 'other', 'recorded_twice')))
      AND NOT (NEW.match IS NULL AND NEW.journal_draft_id IS NULL
        AND OLD.match::text = 'journal'
        AND EXISTS (SELECT 1 FROM journal_drafts d
          JOIN journal_entries r ON r.organization_id = d.organization_id
            AND r.reverses_entry_id = d.entry_id
          WHERE d.organization_id = OLD.organization_id AND d.id = OLD.journal_draft_id))
    THEN
      RAISE EXCEPTION 'a statement line is unmatched only when what matched it is reversed (a bank item never is)'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_kept',
          DETAIL = 'match';
    END IF;
  END IF;
  IF OLD.match IS NULL AND NEW.match IS NULL
    AND (NEW.matched_digest IS NOT NULL OR NEW.posted_on IS NOT NULL
      OR NEW.reopened_at IS DISTINCT FROM OLD.reopened_at
      OR NEW.bank_item_kind IS NOT NULL OR NEW.fx_rate IS NOT NULL
      OR NEW.journal_draft_id IS NOT NULL)
  THEN
    RAISE EXCEPTION 'an unmatched statement line has no match columns'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_kept',
        DETAIL = 'match';
  END IF;
  IF OLD.match IS NULL AND NEW.match::text IN ('bank_item', 'journal') THEN
    IF EXISTS (SELECT 1 FROM books_settings b
      WHERE b.organization_id = NEW.organization_id AND b.entity_id = NEW.entity_id
        AND b.ledger_start_on IS NOT NULL AND NEW.line_on <= b.ledger_start_on)
    THEN
      RAISE EXCEPTION 'a statement line on or before the books'' start is only linked'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_kept',
          DETAIL = 'before_start';
    END IF;
    IF NEW.match::text = 'bank_item'
      AND (NEW.bank_item_kind::text = 'interest_received') <> (NEW.direction::text = 'credit')
    THEN
      RAISE EXCEPTION 'a bank item''s template fits its line: interest on money in, charges and WHT on money out'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_kept',
          DETAIL = 'template';
    END IF;
    IF NEW.match::text = 'journal' AND NOT EXISTS (SELECT 1 FROM journal_drafts d
      JOIN journal_entries e ON e.organization_id = d.organization_id AND e.id = d.entry_id
        AND e.source_type::text = 'manual_journal' AND e.source_id = d.id
        AND e.event::text = 'posted'
      WHERE d.organization_id = NEW.organization_id AND d.id = NEW.journal_draft_id
        AND d.clears_statement_line_id = NEW.id AND e.entry_date = NEW.posted_on
        AND EXISTS (SELECT 1 FROM journal_lines l
          JOIN ledger_accounts a ON a.organization_id = l.organization_id AND a.id = l.account_id
          WHERE l.organization_id = e.organization_id AND l.entry_id = e.id
            AND a.collection_account_id = NEW.collection_account_id
            AND l.currency_amount = CASE WHEN NEW.direction::text = 'credit'
              THEN NEW.amount ELSE -NEW.amount END))
    THEN
      RAISE EXCEPTION 'a statement line is cleared only by the posted journal that clears it, for its amount'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_kept',
          DETAIL = 'journal';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 4. bank_item_open: a bank item is dated where a record may be (0103's ledger_source_open:
--    refused in a locked month, or on or before the books' start once the opening balances are
--    sent). Spec *Month locking*: "bank items" are refused at the source. The service dates it
--    the first open day first, so this only stops a raw write.
CREATE FUNCTION bank_item_open() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM ledger_source_open(NEW.organization_id, NEW.entity_id, NEW.posted_on, 'a bank item');
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_item_open
  BEFORE UPDATE OF bank_item_kind ON bank_statement_lines
  FOR EACH ROW
  WHEN (NEW.bank_item_kind IS NOT NULL AND OLD.bank_item_kind IS NULL)
  EXECUTE FUNCTION bank_item_open();
--> statement-breakpoint

-- 5. unmatched_money_kept (0131), re-created with `cleared` (decision 0095):
--    - open → cleared only when the journal that clears this row has posted, with a naira debit
--      for the row's amount on suspense or opening balance equity (money inside the opening
--      balances, owner slice 13 §13 Q1);
--    - cleared → open only once that entry has a reversal, its columns cleared;
--    - the cleared columns change only as the status moves.
--    Everything 0131 kept is kept the same way.
CREATE OR REPLACE FUNCTION unmatched_money_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_scrub constant text[] := ARRAY['payer', 'narration', 'personal_data_scrubbed_at',
    'updated_at'];
  v_flow constant text[] := ARRAY['status', 'resolved_receipt_id', 'resolved_by_user_id',
    'resolved_at', 'resolved_digest', 'left_note', 'left_by_user_id', 'left_at', 'closed_note',
    'closed_by_user_id', 'closed_at', 'cleared_draft_id', 'cleared_by_user_id', 'cleared_at'];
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
      OR NEW.cleared_draft_id IS DISTINCT FROM OLD.cleared_draft_id
      OR NEW.cleared_by_user_id IS DISTINCT FROM OLD.cleared_by_user_id
      OR NEW.cleared_at IS DISTINCT FROM OLD.cleared_at
    THEN
      RAISE EXCEPTION 'Unmatched money in is matched, closed or cleared only as its status moves'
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
  ELSIF was = 'open' AND now_status = 'cleared' THEN
    IF NOT EXISTS (SELECT 1 FROM journal_drafts d
      JOIN journal_entries e ON e.organization_id = d.organization_id AND e.id = d.entry_id
        AND e.source_type::text = 'manual_journal' AND e.source_id = d.id
        AND e.event::text = 'posted'
      WHERE d.organization_id = NEW.organization_id AND d.id = NEW.cleared_draft_id
        AND d.clears_unmatched_money_id = NEW.id
        AND EXISTS (SELECT 1 FROM journal_lines l
          JOIN ledger_posting_roles p ON p.organization_id = l.organization_id
            AND p.account_id = l.account_id
            AND p.role::text IN ('suspense', 'opening_balance_equity')
          WHERE l.organization_id = e.organization_id AND l.entry_id = e.id
            AND l.currency = 'NGN' AND l.debit = NEW.amount))
    THEN
      RAISE EXCEPTION 'Unmatched money in is cleared only by the posted journal that clears it, for its amount'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'unmatched_money_kept',
          DETAIL = 'cleared';
    END IF;
  ELSIF was = 'cleared' AND now_status = 'open' THEN
    IF NOT EXISTS (SELECT 1 FROM journal_drafts d
      JOIN journal_entries r ON r.organization_id = d.organization_id
        AND r.reverses_entry_id = d.entry_id
      WHERE d.organization_id = OLD.organization_id AND d.id = OLD.cleared_draft_id)
    THEN
      RAISE EXCEPTION 'Unmatched money in opens again only when the journal that cleared it is reversed'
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

-- 5b. journal_drafts_undo_release: the one change a discarded journal allows. Undo of an import
--     (which names its statement in `vento.statement_undo`, as 0133 does) lets go of the line a
--     discarded clearing journal named, so the line can be removed; nothing else on it changes.
CREATE FUNCTION journal_drafts_undo_release(o journal_drafts, n journal_drafts) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT o.status::text = 'discarded' AND n.status::text = 'discarded'
    AND o.clears_statement_line_id IS NOT NULL AND n.clears_statement_line_id IS NULL
    AND (to_jsonb(n) - 'clears_statement_line_id' - 'updated_at')
      = (to_jsonb(o) - 'clears_statement_line_id' - 'updated_at')
    AND EXISTS (SELECT 1 FROM bank_statement_lines l
      WHERE l.organization_id = o.organization_id AND l.id = o.clears_statement_line_id
        AND l.statement_id::text = current_setting('vento.statement_undo', true))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION journal_drafts_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'journal drafts are never removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text <> 'draft' THEN
      RAISE EXCEPTION 'a journal starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'born_draft';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.organization_id <> OLD.organization_id OR NEW.entity_id <> OLD.entity_id
    OR NEW.client_key <> OLD.client_key OR NEW.created_by_user_id <> OLD.created_by_user_id
    OR NEW.created_at <> OLD.created_at
  THEN
    RAISE EXCEPTION 'a journal draft keeps its company, key and maker'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'identity';
  END IF;
  -- 0135: Undo of an import lets go of a discarded journal's line (nothing else changes).
  IF journal_drafts_undo_release(OLD, NEW) THEN
    RETURN NEW;
  END IF;
  IF OLD.status::text IN ('posted', 'discarded') THEN
    RAISE EXCEPTION 'a posted or discarded journal draft never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'closed';
  END IF;
  IF (OLD.status::text, NEW.status::text) NOT IN (('draft', 'draft'), ('draft', 'sent'),
    ('draft', 'discarded'), ('sent', 'draft'), ('sent', 'sent'), ('sent', 'posted'))
  THEN
    RAISE EXCEPTION 'a journal moves draft, sent, posted (or back to draft from sent, or discarded)'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'status';
  END IF;
  IF OLD.status::text = 'sent' AND (NEW.entry_on <> OLD.entry_on
    OR NEW.description <> OLD.description OR NEW.reason IS DISTINCT FROM OLD.reason
    OR NEW.total_debits <> OLD.total_debits OR NEW.line_count <> OLD.line_count
    OR NEW.editor_user_ids <> OLD.editor_user_ids)
  THEN
    RAISE EXCEPTION 'a sent journal keeps what was sent'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'frozen';
  END IF;
  IF OLD.status::text = 'sent' AND NEW.status::text = 'sent' AND (
    NEW.sent_at IS DISTINCT FROM OLD.sent_at OR NEW.sent_by_user_id IS DISTINCT FROM OLD.sent_by_user_id
    OR (OLD.approval_request_id IS NOT NULL
      AND NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id))
  THEN
    RAISE EXCEPTION 'a sent journal keeps who sent it and its request'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'frozen';
  END IF;
  -- Posted names its own entry: this draft's (manual_journal, id, posted), in its company.
  IF NEW.status::text = 'posted' AND NOT EXISTS (
    SELECT 1 FROM journal_entries e
    WHERE e.organization_id = NEW.organization_id AND e.id = NEW.entry_id
      AND e.entity_id = NEW.entity_id AND e.source_type::text = 'manual_journal'
      AND e.source_id = NEW.id AND e.event::text = 'posted')
  THEN
    RAISE EXCEPTION 'a posted journal names the entry it posted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'own_entry';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- 6. journal_drafts_clears: what a journal clears is set when it is drafted, on a row or line
--    still open then (naira Paystack money only: foreign money posted nothing), and never
--    changes.
CREATE FUNCTION journal_drafts_clears() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.clears_unmatched_money_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM unmatched_money u
      WHERE u.organization_id = NEW.organization_id AND u.id = NEW.clears_unmatched_money_id
        AND u.status::text = 'open' AND u.currency = 'NGN')
    THEN
      RAISE EXCEPTION 'a journal clears only open naira money in Unmatched money in'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_clears', DETAIL = 'open';
    END IF;
    IF NEW.clears_statement_line_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM bank_statement_lines l
      WHERE l.organization_id = NEW.organization_id AND l.id = NEW.clears_statement_line_id
        AND l.match IS NULL)
    THEN
      RAISE EXCEPTION 'a journal clears only an unmatched statement line'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_clears', DETAIL = 'open';
    END IF;
    RETURN NEW;
  END IF;
  IF journal_drafts_undo_release(OLD, NEW) THEN
    RETURN NEW;
  END IF;
  IF NEW.clears_unmatched_money_id IS DISTINCT FROM OLD.clears_unmatched_money_id
    OR NEW.clears_statement_line_id IS DISTINCT FROM OLD.clears_statement_line_id
  THEN
    RAISE EXCEPTION 'a journal keeps what it clears'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_clears', DETAIL = 'kept';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_drafts_clears
  BEFORE INSERT OR UPDATE ON journal_drafts
  FOR EACH ROW EXECUTE FUNCTION journal_drafts_clears();
