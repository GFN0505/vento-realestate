-- Finance slice 14 PR 1 (plan §3 "0133"; decision 0094): the guards on bank statements. As 0131:
-- the app connects as the table owner, so triggers, not grants, keep these; every function pins
-- its search_path (0057's rule) and raises check_violation naming itself in CONSTRAINT, with
-- DETAIL saying which rule. The services check first under the same locks, so these only stop a
-- raw write or a forgotten path.

-- 1. bank_statement_lines_kept: a line's figures are the bank's.
--    - What the bank says (and the line's keys) never changes.
--    - The proposal and the Leave for later note change only while the line is unmatched.
--    - The match is set once, with its columns, and goes back to unmatched only when its receipt
--      has a reversal for a reason that reopens the line (the wrong sale, the wrong amount, other,
--      recorded twice); then every match column is cleared. A settlement link is final here.
--    - A line is deleted only unmatched, by its statement's Undo (undo.ts sets
--      `vento.statement_undo` to the statement's id), within the job's 7 days.
CREATE FUNCTION bank_statement_lines_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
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
  IF OLD.match IS NOT NULL
    AND (NEW.match IS DISTINCT FROM OLD.match
      OR NEW.receipt_id IS DISTINCT FROM OLD.receipt_id
      OR NEW.paystack_settlement_id IS DISTINCT FROM OLD.paystack_settlement_id
      OR NEW.posted_on IS DISTINCT FROM OLD.posted_on
      OR NEW.matched_by_user_id IS DISTINCT FROM OLD.matched_by_user_id
      OR NEW.matched_at IS DISTINCT FROM OLD.matched_at
      OR NEW.matched_digest IS DISTINCT FROM OLD.matched_digest)
  THEN
    IF NOT (NEW.match IS NULL AND NEW.matched_digest IS NULL
      AND OLD.match::text IN ('receipt_linked', 'receipt_recorded')
      AND EXISTS (SELECT 1 FROM receipt_reversals v
        WHERE v.organization_id = OLD.organization_id AND v.receipt_id = OLD.receipt_id
          AND v.reason::text IN ('wrong_subscription', 'wrong_amount', 'other', 'recorded_twice')))
    THEN
      RAISE EXCEPTION 'a statement line is unmatched only when its receipt is reversed for a reason that reopens it'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_kept',
          DETAIL = 'match';
    END IF;
  END IF;
  IF OLD.match IS NULL AND NEW.match IS NULL
    AND (NEW.matched_digest IS NOT NULL OR NEW.posted_on IS NOT NULL
      OR NEW.reopened_at IS DISTINCT FROM OLD.reopened_at)
  THEN
    RAISE EXCEPTION 'an unmatched statement line has no match columns'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_kept',
        DETAIL = 'match';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_statement_lines_kept
  BEFORE UPDATE OR DELETE ON bank_statement_lines
  FOR EACH ROW EXECUTE FUNCTION bank_statement_lines_kept();
--> statement-breakpoint

-- 2. bank_statement_lines_born: a line starts unmatched, with no note.
CREATE FUNCTION bank_statement_lines_born() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.match IS NOT NULL OR NEW.left_note IS NOT NULL OR NEW.matched_digest IS NOT NULL
    OR NEW.posted_on IS NOT NULL OR NEW.reopened_at IS NOT NULL
  THEN
    RAISE EXCEPTION 'a statement line starts unmatched'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statement_lines_born',
        DETAIL = 'match';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_statement_lines_born
  BEFORE INSERT ON bank_statement_lines
  FOR EACH ROW EXECUTE FUNCTION bank_statement_lines_born();
--> statement-breakpoint

-- 3. bank_line_targets: what a line is matched to is the line's own money. A receipt is a
--    receipt (not an opening position) into the line's bank account, in its currency, for its
--    amount, and not reversed when it's linked; a settlement is Paystack's payout into the line's
--    bank account for its amount, in naira (a `not_naira` settlement posted nothing).
--    (A settlement into another account is never linked: rule 2b.)
CREATE FUNCTION bank_line_targets() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.receipt_id IS NOT NULL AND NEW.receipt_id IS DISTINCT FROM OLD.receipt_id
    AND NOT EXISTS (SELECT 1 FROM receipts r
      WHERE r.organization_id = NEW.organization_id AND r.id = NEW.receipt_id
        AND r.kind::text = 'receipt' AND r.collection_account_id = NEW.collection_account_id
        AND r.currency = NEW.currency AND r.amount = NEW.amount
        AND r.status::text <> 'reversed')
  THEN
    RAISE EXCEPTION 'a statement line is matched to a receipt into its account for its amount'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_line_targets', DETAIL = 'receipt';
  END IF;
  IF NEW.paystack_settlement_id IS NOT NULL
    AND NEW.paystack_settlement_id IS DISTINCT FROM OLD.paystack_settlement_id
    AND NOT EXISTS (SELECT 1 FROM paystack_settlements p
      WHERE p.organization_id = NEW.organization_id AND p.id = NEW.paystack_settlement_id
        AND p.bank_account_id = NEW.collection_account_id
        AND p.effective_amount = NEW.amount AND p.currency = NEW.currency
        AND p."check"::text <> 'not_naira')
  THEN
    RAISE EXCEPTION 'a statement line is linked to a Paystack settlement into its account for its amount'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_line_targets', DETAIL = 'settlement';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_line_targets
  BEFORE UPDATE OF receipt_id, paystack_settlement_id ON bank_statement_lines
  FOR EACH ROW EXECUTE FUNCTION bank_line_targets();
--> statement-breakpoint

-- 4. bank_statements_kept: a statement is never changed, and is deleted only once its lines are
--    (its Undo).
CREATE FUNCTION bank_statements_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a bank statement is never changed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statements_kept', DETAIL = 'update';
  END IF;
  IF EXISTS (SELECT 1 FROM bank_statement_lines l
    WHERE l.organization_id = OLD.organization_id AND l.statement_id = OLD.id)
  THEN
    RAISE EXCEPTION 'a bank statement is removed only after its lines'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bank_statements_kept', DETAIL = 'delete';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bank_statements_kept
  BEFORE UPDATE OR DELETE ON bank_statements
  FOR EACH ROW EXECUTE FUNCTION bank_statements_kept();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too (0029's function).
CREATE TRIGGER bank_statements_no_truncate
  BEFORE TRUNCATE ON bank_statements
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER bank_statement_lines_no_truncate
  BEFORE TRUNCATE ON bank_statement_lines
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint

-- 5. import_jobs_flow (0039's, re-created): a statement job also keeps its company and account.
CREATE OR REPLACE FUNCTION import_jobs_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was text := OLD.status::text;
  now_is text := NEW.status::text;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.collection_account_id IS DISTINCT FROM OLD.collection_account_id
    OR NEW.file_name IS DISTINCT FROM OLD.file_name
    OR NEW.file_bytes IS DISTINCT FROM OLD.file_bytes
    OR NEW.file_sha256 IS DISTINCT FROM OLD.file_sha256
    OR NEW.sheet_name IS DISTINCT FROM OLD.sheet_name
    OR NEW.header_row IS DISTINCT FROM OLD.header_row
    OR NEW.mapping IS DISTINCT FROM OLD.mapping
    OR NEW.row_count IS DISTINCT FROM OLD.row_count
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'an import keeps its kind, project, account, file and mapping'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_flow';
  END IF;
  IF now_is IS DISTINCT FROM was
    AND NOT ((was = 'staged' AND now_is IN ('imported', 'discarded', 'waiting'))
      OR (was = 'waiting' AND now_is IN ('imported', 'staged'))
      OR (was = 'imported' AND now_is = 'undone'))
  THEN
    RAISE EXCEPTION 'an import moves only staged → imported, discarded or waiting, waiting → imported or staged, and imported → undone'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_flow';
  END IF;
  IF NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id
    AND NOT ((was = 'staged' AND now_is = 'waiting' AND OLD.approval_request_id IS NULL)
      OR (was = 'waiting' AND now_is = 'staged' AND NEW.approval_request_id IS NULL))
  THEN
    RAISE EXCEPTION 'an import''s approval request is set when it starts waiting and cleared only when it is staged again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_flow';
  END IF;
  IF NEW.last_approval_request_id IS DISTINCT FROM OLD.last_approval_request_id
    AND NOT ((was = 'waiting' AND now_is = 'staged'
        AND NEW.last_approval_request_id = OLD.approval_request_id)
      OR (was = 'staged' AND now_is = 'waiting' AND NEW.last_approval_request_id IS NULL))
  THEN
    RAISE EXCEPTION 'an import''s last approval request is kept when it is staged again and cleared only when it is sent again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_flow';
  END IF;
  IF (OLD.imported_at IS NOT NULL
      AND (NEW.imported_at IS DISTINCT FROM OLD.imported_at
        OR NEW.imported_by_user_id IS DISTINCT FROM OLD.imported_by_user_id
        OR NEW.undo_until IS DISTINCT FROM OLD.undo_until
        OR NEW.summary IS DISTINCT FROM OLD.summary))
    OR (OLD.undone_at IS NOT NULL
      AND (NEW.undone_at IS DISTINCT FROM OLD.undone_at
        OR NEW.undone_by_user_id IS DISTINCT FROM OLD.undone_by_user_id))
    OR (OLD.discarded_at IS NOT NULL AND NEW.discarded_at IS DISTINCT FROM OLD.discarded_at)
  THEN
    RAISE EXCEPTION 'an import''s steps are written once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_flow';
  END IF;
  RETURN NEW;
END;
$$;
