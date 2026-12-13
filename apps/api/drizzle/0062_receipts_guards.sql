-- Payments slice 2 (plan §3): collection accounts, receipts, allocations and reversals. The app
-- connects as the table owner, so triggers, not grants, keep these. Each raises check_violation
-- naming itself in CONSTRAINT (isGuardViolation tells them apart), and every function pins its
-- search_path, as 0057's do. 0061 ran in this same transaction and added a value to file_purpose,
-- so statuses are compared as text throughout.

-- Receipts, allocations, reversals and accounts are history: reversed or archived, never removed.
CREATE FUNCTION payments_history_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% rows are kept: reverse or archive them instead', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'payments_history_kept';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payments_history_kept BEFORE DELETE ON receipts
  FOR EACH ROW EXECUTE FUNCTION payments_history_kept();
--> statement-breakpoint
CREATE TRIGGER payments_history_kept BEFORE DELETE ON receipt_allocations
  FOR EACH ROW EXECUTE FUNCTION payments_history_kept();
--> statement-breakpoint
CREATE TRIGGER payments_history_kept BEFORE DELETE ON receipt_reversals
  FOR EACH ROW EXECUTE FUNCTION payments_history_kept();
--> statement-breakpoint
CREATE TRIGGER payments_history_kept BEFORE DELETE ON collection_accounts
  FOR EACH ROW EXECUTE FUNCTION payments_history_kept();
--> statement-breakpoint
-- Allocations and reversals are written once (decision 0043: the ledger replays them exactly).
CREATE FUNCTION payments_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% rows never change', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'payments_append_only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payments_append_only BEFORE UPDATE ON receipt_allocations
  FOR EACH ROW EXECUTE FUNCTION payments_append_only();
--> statement-breakpoint
CREATE TRIGGER payments_append_only BEFORE UPDATE ON receipt_reversals
  FOR EACH ROW EXECUTE FUNCTION payments_append_only();
--> statement-breakpoint
-- A receipt lands only on a subscription that takes money (offered, active, completed), and is
-- born recorded or held with nothing issued or reversed yet. Backs up the service, which locks
-- the subscription first (decision 0042 as amended): a lapsed sale never takes a receipt.
CREATE FUNCTION receipts_born() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sub_status text;
BEGIN
  SELECT s.status::text INTO sub_status FROM subscriptions s
    WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id;
  IF sub_status IS NULL OR sub_status NOT IN ('offered', 'active', 'completed') THEN
    RAISE EXCEPTION 'a receipt needs an offered, active or completed subscription'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_born';
  END IF;
  IF NEW.status::text NOT IN ('recorded', 'held')
    OR (NEW.status::text = 'held') <> (NEW.held_at IS NOT NULL)
    OR NEW.cleared_at IS NOT NULL OR NEW.reversed_at IS NOT NULL
    OR NEW.pdf_file_id IS NOT NULL OR NEW.reversed_pdf_file_id IS NOT NULL
    OR NEW.emailed_at IS NOT NULL
  THEN
    RAISE EXCEPTION 'a receipt is born recorded or held, with nothing issued yet'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_born';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER receipts_born BEFORE INSERT ON receipts
  FOR EACH ROW EXECUTE FUNCTION receipts_born();
--> statement-breakpoint
-- A receipt's moves (plan §2): recorded → reversed; held → recorded (cleared, once) | reversed.
-- Its money, dates, account, buyer, rate and snapshot never change; the PDF links are set once
-- each (the "Reversed" re-render only once reversed), and the emailed and reversed stamps once.
CREATE FUNCTION receipts_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was text := OLD.status::text;
  now_status text := NEW.status::text;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.number IS DISTINCT FROM OLD.number
    OR NEW.received_on IS DISTINCT FROM OLD.received_on
    OR NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.fx_rate IS DISTINCT FROM OLD.fx_rate
    OR NEW.fx_rate_source IS DISTINCT FROM OLD.fx_rate_source
    OR NEW.fx_rate_date IS DISTINCT FROM OLD.fx_rate_date
    OR NEW.amount_ngn IS DISTINCT FROM OLD.amount_ngn
    OR NEW.method IS DISTINCT FROM OLD.method
    OR NEW.collection_account_id IS DISTINCT FROM OLD.collection_account_id
    OR NEW.bank_reference IS DISTINCT FROM OLD.bank_reference
    OR NEW.note IS DISTINCT FROM OLD.note
    OR NEW.held_at IS DISTINCT FROM OLD.held_at
    OR NEW.held_rule_id IS DISTINCT FROM OLD.held_rule_id
    OR NEW.hold_reason IS DISTINCT FROM OLD.hold_reason
    OR NEW.request_key IS DISTINCT FROM OLD.request_key
    OR NEW.duplicate_of_receipt_id IS DISTINCT FROM OLD.duplicate_of_receipt_id
    OR NEW.recorded_by_user_id IS DISTINCT FROM OLD.recorded_by_user_id
    OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.pdf_file_id IS NOT NULL AND NEW.pdf_file_id IS DISTINCT FROM OLD.pdf_file_id)
    OR (OLD.reversed_pdf_file_id IS NOT NULL
      AND NEW.reversed_pdf_file_id IS DISTINCT FROM OLD.reversed_pdf_file_id)
    OR (OLD.emailed_at IS NOT NULL AND NEW.emailed_at IS DISTINCT FROM OLD.emailed_at)
    OR (OLD.reversed_at IS NOT NULL AND NEW.reversed_at IS DISTINCT FROM OLD.reversed_at)
  THEN
    RAISE EXCEPTION 'a receipt never changes: reverse it and record it again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_flow';
  END IF;
  IF was <> now_status AND NOT (
    (was = 'recorded' AND now_status = 'reversed')
    OR (was = 'held' AND now_status IN ('recorded', 'reversed')))
  THEN
    RAISE EXCEPTION 'a receipt moves recorded → reversed or held → recorded | reversed, never back'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_flow';
  END IF;
  -- Clearing is the held → recorded move itself, once.
  IF (NEW.cleared_at IS DISTINCT FROM OLD.cleared_at
      OR NEW.cleared_by_user_id IS DISTINCT FROM OLD.cleared_by_user_id
      OR NEW.clear_note IS DISTINCT FROM OLD.clear_note
      OR NEW.no_other_clearer IS DISTINCT FROM OLD.no_other_clearer)
    AND NOT (was = 'held' AND now_status = 'recorded')
  THEN
    RAISE EXCEPTION 'held cash is cleared once, as it leaves the hold'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_flow';
  END IF;
  IF was = 'held' AND now_status = 'recorded' AND NEW.cleared_at IS NULL THEN
    RAISE EXCEPTION 'held cash leaves the hold only by being cleared'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_flow';
  END IF;
  -- Nothing goes out for held cash (spec: no PDF or email until cleared).
  IF now_status = 'held' AND (NEW.pdf_file_id IS NOT NULL OR NEW.emailed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'held cash has no receipt PDF or email until it is cleared'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER receipts_flow BEFORE UPDATE ON receipts
  FOR EACH ROW EXECUTE FUNCTION receipts_flow();
--> statement-breakpoint
-- At commit: a reversed receipt has its reversal row (who, why, which request), written in the
-- same transaction by the approval's last step.
CREATE FUNCTION receipts_reversal_recorded() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.status::text = 'reversed' AND NOT EXISTS (
    SELECT 1 FROM receipt_reversals v
    WHERE v.organization_id = NEW.organization_id AND v.receipt_id = NEW.id)
  THEN
    RAISE EXCEPTION 'a reversed receipt needs its reversal record'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_reversal_recorded';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER receipts_reversal_recorded
  AFTER UPDATE ON receipts
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION receipts_reversal_recorded();
--> statement-breakpoint
-- At commit, for every allocation written: its receipt's allocations fit the receipt's amount,
-- and its row's counted allocations (receipts not reversed, held cash included) fit the row's
-- amount. Money is never allocated twice.
CREATE FUNCTION receipt_allocations_fit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF (SELECT coalesce(sum(a.amount), 0) FROM receipt_allocations a
      WHERE a.organization_id = NEW.organization_id AND a.receipt_id = NEW.receipt_id)
    > (SELECT r.amount FROM receipts r
      WHERE r.organization_id = NEW.organization_id AND r.id = NEW.receipt_id)
  THEN
    RAISE EXCEPTION 'a receipt''s allocations can''t exceed its amount'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipt_allocations_fit';
  END IF;
  IF (SELECT coalesce(sum(a.amount), 0) FROM receipt_allocations a
      JOIN receipts r ON r.organization_id = a.organization_id AND r.id = a.receipt_id
      WHERE a.organization_id = NEW.organization_id AND a.schedule_row_id = NEW.schedule_row_id
        AND r.status::text <> 'reversed')
    > (SELECT s.amount FROM schedule_rows s
      WHERE s.organization_id = NEW.organization_id AND s.id = NEW.schedule_row_id)
  THEN
    RAISE EXCEPTION 'a schedule row can''t be paid more than its amount'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipt_allocations_fit';
  END IF;
  IF EXISTS (SELECT 1 FROM schedule_rows s
    WHERE s.organization_id = NEW.organization_id AND s.id = NEW.schedule_row_id
      AND s.voided_at IS NOT NULL)
  THEN
    RAISE EXCEPTION 'a void schedule row takes no money'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipt_allocations_fit';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER receipt_allocations_fit
  AFTER INSERT ON receipt_allocations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION receipt_allocations_fit();
--> statement-breakpoint
-- A collection account stays with its company and organization; once a receipt names it, its
-- number, bank code and currency are frozen (the ledger posts to it, decision 0043).
CREATE FUNCTION collection_accounts_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a collection account stays with its company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'collection_accounts_fixed';
  END IF;
  IF (NEW.account_number IS DISTINCT FROM OLD.account_number
      OR NEW.bank_code IS DISTINCT FROM OLD.bank_code
      OR NEW.currency IS DISTINCT FROM OLD.currency)
    AND EXISTS (SELECT 1 FROM receipts r
      WHERE r.organization_id = OLD.organization_id AND r.collection_account_id = OLD.id)
  THEN
    RAISE EXCEPTION 'a receipt names this account: its number, bank and currency are frozen'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'collection_accounts_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER collection_accounts_fixed BEFORE UPDATE ON collection_accounts
  FOR EACH ROW EXECUTE FUNCTION collection_accounts_fixed();
--> statement-breakpoint
-- A new account never lands on an archived company (backs up the service).
CREATE FUNCTION collection_accounts_writable() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM entities e
    WHERE e.organization_id = NEW.organization_id AND e.id = NEW.entity_id
      AND e.archived_at IS NOT NULL)
  THEN
    RAISE EXCEPTION 'an archived company takes no new bank accounts'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'collection_accounts_writable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER collection_accounts_writable BEFORE INSERT ON collection_accounts
  FOR EACH ROW EXECUTE FUNCTION collection_accounts_writable();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too (0053's function).
CREATE TRIGGER collection_accounts_no_truncate BEFORE TRUNCATE ON collection_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION payments_no_truncate();
--> statement-breakpoint
CREATE TRIGGER receipts_no_truncate BEFORE TRUNCATE ON receipts
  FOR EACH STATEMENT EXECUTE FUNCTION payments_no_truncate();
--> statement-breakpoint
CREATE TRIGGER receipt_allocations_no_truncate BEFORE TRUNCATE ON receipt_allocations
  FOR EACH STATEMENT EXECUTE FUNCTION payments_no_truncate();
--> statement-breakpoint
CREATE TRIGGER receipt_reversals_no_truncate BEFORE TRUNCATE ON receipt_reversals
  FOR EACH STATEMENT EXECUTE FUNCTION payments_no_truncate();
--> statement-breakpoint
-- The AML cash limits (plan §6, decision 0005): starting points from the Act, unverified until
-- compliance confirms them against the gazetted text and current SCUML guidance. While
-- unverified the value applies (holding is the cautious act); with no row for a day, every cash
-- receipt is held. The Act says "in excess of"; the spec holds "at or above" (Sales question 6).
-- Idempotent: skipped when any rule for the code already covers that day.
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'aml.cash_limit_individual', 'NG', 5000000.0000, 'naira', DATE '2022-05-12',
  'Money Laundering (Prevention and Prohibition) Act 2022, s.2(1): no individual or body corporate shall make or accept a cash payment in excess of ₦5,000,000 (individual) or ₦10,000,000 (body corporate) except through a financial institution. Starting point; compliance to confirm against the gazetted text and current SCUML guidance.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'aml.cash_limit_individual' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2022-05-12')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'aml.cash_limit_company', 'NG', 10000000.0000, 'naira', DATE '2022-05-12',
  'Money Laundering (Prevention and Prohibition) Act 2022, s.2(1): no individual or body corporate shall make or accept a cash payment in excess of ₦5,000,000 (individual) or ₦10,000,000 (body corporate) except through a financial institution. Starting point; compliance to confirm against the gazetted text and current SCUML guidance.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'aml.cash_limit_company' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2022-05-12')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
-- Idempotent: the default rule *Reverse a receipt* (plan §6), for every organization with an
-- active owner and no rule for the action yet: any amount, step 1 Finance, all companies. New
-- organizations get it at sign-up (seedDefaultRules reads the same catalog values). One
-- statement, as 0057's.
WITH defaults AS MATERIALIZED (
  SELECT o.id AS organization_id, owner.member_id AS owner_member_id, uuidv7() AS rule_id,
    uuidv7() AS step_id
  FROM organizations o
  JOIN LATERAL (
    SELECT m.id AS member_id FROM members m
    JOIN roles r ON r.id = m.role_id AND r.organization_id = m.organization_id
    WHERE m.organization_id = o.id AND m.status = 'active' AND r.key = 'owner'
    ORDER BY m.joined_at, m.id
    LIMIT 1
  ) owner ON true
  WHERE NOT EXISTS (
    SELECT 1 FROM approval_rules ar
    WHERE ar.organization_id = o.id AND ar.action_key = 'finance.receipt.reverse'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'finance.receipt.reverse', NULL, true, owner_member_id
  FROM defaults
),
new_steps AS (
  INSERT INTO approval_rule_steps (id, organization_id, rule_id, position)
  SELECT step_id, organization_id, rule_id, 1 FROM defaults
),
audited AS (
  INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
    target_id, target_label, after, metadata)
  SELECT organization_id, NULL, 'System', 'approval_rule.created', 'approval_rule', rule_id,
    'Reverse a receipt',
    jsonb_build_object(
      'action', 'Reverse a receipt',
      'when', 'Any amount',
      'approvedBy', 'Owner or Finance',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'finance.receipt.reverse',
      'version', 1,
      'migration', '0062_receipts_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key IN ('finance', 'owner') AND r.is_system;
