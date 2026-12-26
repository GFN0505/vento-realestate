-- Bank parents take no lines (Finance slice 5 PR 3 server checks). 1100 Bank: NGN accounts and
-- 1150 Bank: foreign (the accounts the bank_ngn and bank_foreign roles name, or any account with
-- bank accounts under it) hold each bank account's own ledger account (1100-01 …, created with the
-- bank account, decision 0072); money in a bank is posted there, so balances, revaluation and
-- bank reconciliation see it. No system source posts to the parents (sources target a bank by
-- its collection account, which resolves to the child; the bank_ngn and bank_foreign roles only
-- place new children). The typed lines of opening balances and manual journals are refused in
-- words first (openings/typed.ts `accountRefusal`); this is the ledger's own guard, for every
-- posting path. Lines already posted are untouched (the guard runs on insert), and a reversal
-- is exempt because it mirrors its original line for line. The rest is 0090's function as it
-- was.
CREATE OR REPLACE FUNCTION journal_lines_valid() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  acct record;
  v_off timestamptz;
BEGIN
  SELECT a.archived_at, a.entity_id, a.collection_account_id, a.required_dimensions INTO acct
    FROM ledger_accounts a WHERE a.organization_id = NEW.organization_id AND a.id = NEW.account_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF acct.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'an archived account takes no lines'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
  END IF;
  SELECT c.switched_off_at INTO v_off FROM ledger_account_companies c
    WHERE c.organization_id = NEW.organization_id AND c.entity_id = NEW.entity_id
      AND c.account_id = NEW.account_id;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'this account is switched off in this company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
  END IF;
  -- A bank parent (the account the bank_ngn or bank_foreign role names, 1100 and 1150, or any
  -- with bank accounts under it) takes no new lines: money in a bank
  -- sits on that bank account's own ledger account. A reversal is exempt: it mirrors lines
  -- posted before the parent had children, line for line (journal_entries_reversal).
  IF (EXISTS (SELECT 1 FROM ledger_accounts b
        WHERE b.organization_id = NEW.organization_id AND b.parent_id = NEW.account_id
          AND b.collection_account_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM ledger_posting_roles r
        WHERE r.organization_id = NEW.organization_id AND r.account_id = NEW.account_id
          AND r.role::text IN ('bank_ngn', 'bank_foreign')))
    AND NOT EXISTS (SELECT 1 FROM journal_entries e
      WHERE e.organization_id = NEW.organization_id AND e.id = NEW.entry_id
        AND e.reverses_entry_id IS NOT NULL)
  THEN
    RAISE EXCEPTION 'a bank parent takes no lines: post to its bank account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid', DETAIL = 'bank_parent';
  END IF;
  IF acct.collection_account_id IS NOT NULL AND (acct.entity_id <> NEW.entity_id
      OR NEW.collection_account_id IS DISTINCT FROM acct.collection_account_id) THEN
    RAISE EXCEPTION 'a bank account''s ledger account posts only in its company, for that account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(acct.required_dimensions) d
    WHERE CASE d::text
      WHEN 'project' THEN NEW.project_id
      WHEN 'phase' THEN NEW.phase_id
      WHEN 'subscription' THEN NEW.subscription_id
      WHEN 'contact' THEN NEW.contact_id
      WHEN 'counterparty_entity' THEN NEW.counterparty_entity_id
      WHEN 'bank_account' THEN NEW.collection_account_id
    END IS NULL)
  THEN
    RAISE EXCEPTION 'this account needs a dimension the line doesn''t have'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
  END IF;
  -- FOR KEY SHARE, as a foreign key would: a concurrent delete of the sale or contact (only a
  -- register import's Undo deletes them, decision 0066) waits for this posting to commit, so
  -- Undo's re-check for lines after taking its delete lock sees it.
  IF NEW.subscription_id IS NOT NULL THEN
    PERFORM 1 FROM subscriptions s
      WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id
        AND s.entity_id = NEW.entity_id
      FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a line''s sale must be one of its company''s'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
    END IF;
  END IF;
  IF NEW.contact_id IS NOT NULL THEN
    PERFORM 1 FROM contacts c
      WHERE c.organization_id = NEW.organization_id AND c.id = NEW.contact_id
      FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a line''s contact must be in its organization'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
