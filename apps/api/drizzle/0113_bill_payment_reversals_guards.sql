-- Finance slice 9 PR 3 (plan §3 `0113`, decision 0084): a bill payment is corrected only by an
-- approved reversal. "Live" now means "with no reversal row" in every 0111 guard (the functions
-- are replaced in place; their triggers keep calling them), a bill moves back from paid or part
-- paid as its payments are reversed, and each reversal commits only with its mirror entry. As
-- 0108 and 0111: each function sets its search_path, reads only rows of NEW's organization and
-- raises check_violation naming its guard in CONSTRAINT. The service checks first under the same
-- locks; these stop a raw write or a forgotten path. `bill_payment_reversals` is new and empty.

-- 1. Reversals are never changed or removed, and are dated where a record may be: not in a locked
--    month, not on or before the books' start (0103), and never before the payment they reverse.
CREATE FUNCTION bill_payment_reversals_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'bill_payment_reversals is append-only: record the payment again instead'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payment_reversals_append_only',
      DETAIL = lower(TG_OP);
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bill_payment_reversals_append_only
  BEFORE UPDATE OR DELETE ON bill_payment_reversals
  FOR EACH ROW EXECUTE FUNCTION bill_payment_reversals_append_only();
--> statement-breakpoint
CREATE TRIGGER bill_payment_reversals_no_truncate
  BEFORE TRUNCATE ON bill_payment_reversals
  FOR EACH STATEMENT EXECUTE FUNCTION bill_payment_reversals_append_only();
--> statement-breakpoint
CREATE FUNCTION bill_payment_reversals_open() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_paid_on date;
BEGIN
  PERFORM ledger_source_open(NEW.organization_id, NEW.entity_id, NEW.reversed_on, 'a reversal');
  -- FOR KEY SHARE: the payment is append-only, so this only orders the read behind its insert.
  SELECT p.paid_on INTO v_paid_on FROM bill_payments p
    WHERE p.organization_id = NEW.organization_id AND p.id = NEW.payment_id
    FOR KEY SHARE;
  IF NEW.reversed_on < v_paid_on THEN
    RAISE EXCEPTION 'a reversal is dated on or after its payment, %', v_paid_on
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payment_reversals_open',
        DETAIL = 'before_payment';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bill_payment_reversals_open
  BEFORE INSERT ON bill_payment_reversals
  FOR EACH ROW EXECUTE FUNCTION bill_payment_reversals_open();
--> statement-breakpoint

-- 2. At commit, a reversal has its entry: the `bill_payment` / `reversed` link names a posted
--    entry of the payment's company, dated the reversal's day, that reverses the payment's `paid`
--    entry (0090's journal_entries_reversal checks it mirrors it line for line). A `reversed`
--    entry for a payment with no reversal row is refused the same way.
CREATE FUNCTION bill_payment_reversals_posted_check(p_org uuid, p_payment uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r record;
  e record;
  v_paid uuid;
BEGIN
  SELECT x.entity_id, x.reversed_on INTO r FROM bill_payment_reversals x
    WHERE x.organization_id = p_org AND x.payment_id = p_payment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a payment''s reversal entry names its reversal'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payment_reversals_posted',
        DETAIL = 'no_reversal';
  END IF;
  SELECT l.entry_id INTO v_paid FROM posting_links l
    WHERE l.organization_id = p_org AND l.source_type::text = 'bill_payment'
      AND l.source_id = p_payment AND l.event::text = 'paid' AND l.outcome::text = 'posted';
  SELECT j.id, j.entity_id, j.entry_date, j.reverses_entry_id INTO e
    FROM posting_links l
    JOIN journal_entries j ON j.organization_id = l.organization_id AND j.id = l.entry_id
    WHERE l.organization_id = p_org AND l.source_type::text = 'bill_payment'
      AND l.source_id = p_payment AND l.event::text = 'reversed' AND l.outcome::text = 'posted';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a reversal commits only with its posted entry'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payment_reversals_posted',
        DETAIL = 'no_entry';
  END IF;
  IF e.entity_id <> r.entity_id OR e.entry_date <> r.reversed_on
      OR e.reverses_entry_id IS DISTINCT FROM v_paid THEN
    RAISE EXCEPTION 'a reversal''s entry is in its company, dated its day, reversing the payment''s'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payment_reversals_posted',
        DETAIL = 'entry_header';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION bill_payment_reversals_posted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'bill_payment_reversals' THEN
    PERFORM bill_payment_reversals_posted_check(NEW.organization_id, NEW.payment_id);
  ELSIF NEW.event::text = 'reversed' THEN
    PERFORM bill_payment_reversals_posted_check(NEW.organization_id, NEW.source_id);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bill_payment_reversals_posted
  AFTER INSERT ON bill_payment_reversals
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION bill_payment_reversals_posted();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_bill_payment_reversed
  AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.source_type::text = 'bill_payment' AND NEW.event::text = 'reversed')
  EXECUTE FUNCTION bill_payment_reversals_posted();
--> statement-breakpoint

-- 3. "Live" is "with no reversal row" (decision 0084), for 0111's over-settling, remainder and
--    status checks, which all read through this function.
CREATE OR REPLACE FUNCTION bill_payments_live(p_org uuid, p_bill uuid)
RETURNS TABLE (id uuid, settled numeric, settles_rest boolean)
LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p.id, p.settled, p.settles_rest FROM bill_payments p
  WHERE p.organization_id = p_org AND p.bill_id = p_bill
    AND NOT EXISTS (SELECT 1 FROM bill_payment_reversals r
      WHERE r.organization_id = p.organization_id AND r.payment_id = p.id);
$$;
--> statement-breakpoint
-- The status check as 0111's, with two changes. A bill that isn't approved, part paid or paid (a
-- void one, once every payment is reversed) may have payments, just no live one. And part paid is
-- read from the amounts alone: reversing the first of two payments leaves the second, which
-- settled the rest when it was made, live on a bill that is part paid again.
CREATE OR REPLACE FUNCTION vendor_bills_paid_status_check(p_org uuid, p_bill uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b record;
  v_count int;
  v_settled numeric;
  v_rest boolean;
  v_want text;
BEGIN
  SELECT v.status::text AS status, v.total INTO b FROM vendor_bills v
    WHERE v.organization_id = p_org AND v.id = p_bill;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT count(*), coalesce(sum(lp.settled), 0), coalesce(bool_or(lp.settles_rest), false)
    INTO v_count, v_settled, v_rest FROM bill_payments_live(p_org, p_bill) lp;
  IF b.status NOT IN ('approved', 'part_paid', 'paid') THEN
    IF v_count > 0 THEN
      RAISE EXCEPTION 'a % bill has no live payments', b.status
        USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_paid_status',
          DETAIL = 'status';
    END IF;
    RETURN;
  END IF;
  v_want := CASE
    WHEN v_count = 0 THEN 'approved'
    WHEN v_settled = b.total AND v_rest THEN 'paid'
    WHEN v_settled < b.total THEN 'part_paid'
    ELSE 'none' END;
  IF v_want <> b.status THEN
    RAISE EXCEPTION 'a bill with % settled of % is %, not %', v_settled, b.total, v_want,
      b.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_paid_status',
        DETAIL = 'status';
  END IF;
END;
$$;
--> statement-breakpoint
-- A reversal moves its bill's status back, so its commit is checked like a payment's.
CREATE CONSTRAINT TRIGGER bill_payment_reversals_paid_status
  AFTER INSERT ON bill_payment_reversals
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION vendor_bills_paid_status();
--> statement-breakpoint

-- 4. As 0111's, plus the way back: part_paid → approved, paid → part_paid, paid → approved. The
--    status check above refuses any of them without the reversal that makes it true. An approved,
--    part-paid or paid bill's void fields are frozen too, except by the void itself.
CREATE OR REPLACE FUNCTION vendor_bills_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_from text;
  v_to text;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'bills are never truncated'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_flow', DETAIL = 'truncate';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a bill is never deleted: void it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_flow', DETAIL = 'delete';
  END IF;
  IF NEW.id <> OLD.id OR NEW.organization_id <> OLD.organization_id
    OR NEW.entity_id <> OLD.entity_id OR NEW.number <> OLD.number
    OR NEW.vendor_id <> OLD.vendor_id OR NEW.created_by_user_id <> OLD.created_by_user_id
    OR NEW.created_at <> OLD.created_at
  THEN
    RAISE EXCEPTION 'a bill''s company, number, vendor and maker never change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_flow', DETAIL = 'fixed';
  END IF;
  v_from := OLD.status::text;
  v_to := NEW.status::text;
  IF v_from = 'void' THEN
    RAISE EXCEPTION 'a void bill never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_flow', DETAIL = 'void';
  END IF;
  IF v_from <> v_to AND (v_from, v_to) NOT IN (('draft', 'waiting'), ('waiting', 'draft'),
      ('waiting', 'approved'), ('draft', 'void'), ('waiting', 'void'), ('approved', 'void'),
      ('approved', 'part_paid'), ('part_paid', 'paid'), ('approved', 'paid'),
      ('part_paid', 'approved'), ('paid', 'part_paid'), ('paid', 'approved')) THEN
    RAISE EXCEPTION 'a bill can''t move from % to %', v_from, v_to
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_flow', DETAIL = 'status';
  END IF;
  -- Sent for approval, the bill the approver reads stays put: its PO, invoice, dates and file.
  -- Coming back to draft (rejected, expired or cancelled) unfreezes it.
  IF v_from = 'waiting' AND v_to <> 'draft' AND (
      NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id
      OR NEW.invoice_number <> OLD.invoice_number OR NEW.invoice_date <> OLD.invoice_date
      OR NEW.bill_date <> OLD.bill_date OR NEW.due_date <> OLD.due_date
      OR NEW.invoice_file_id IS DISTINCT FROM OLD.invoice_file_id)
  THEN
    RAISE EXCEPTION 'a bill waiting for approval keeps its PO, invoice, dates and file'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_flow', DETAIL = 'waiting';
  END IF;
  IF v_from IN ('approved', 'part_paid', 'paid') AND (
      NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id
      OR NEW.invoice_number <> OLD.invoice_number OR NEW.invoice_date <> OLD.invoice_date
      OR NEW.bill_date <> OLD.bill_date OR NEW.due_date <> OLD.due_date
      OR NEW.currency <> OLD.currency OR NEW.subtotal <> OLD.subtotal
      OR NEW.vat_amount <> OLD.vat_amount OR NEW.rounding_amount <> OLD.rounding_amount
      OR NEW.total <> OLD.total OR NEW.invoice_total <> OLD.invoice_total
      OR NEW.vat_rule_id IS DISTINCT FROM OLD.vat_rule_id
      OR NEW.vat_rate IS DISTINCT FROM OLD.vat_rate
      OR NEW.vat_on_costs IS DISTINCT FROM OLD.vat_on_costs
      OR NEW.invoice_file_id IS DISTINCT FROM OLD.invoice_file_id
      OR NEW.note IS DISTINCT FROM OLD.note
      OR NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id
      OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
      OR NEW.approved_by_user_id IS DISTINCT FROM OLD.approved_by_user_id
      -- Only voiding an approved bill writes its void fields; nothing else touches them.
      OR (v_to <> 'void' AND (NEW.voided_at IS DISTINCT FROM OLD.voided_at
        OR NEW.voided_by_user_id IS DISTINCT FROM OLD.voided_by_user_id
        OR NEW.void_reason IS DISTINCT FROM OLD.void_reason)))
  THEN
    RAISE EXCEPTION 'an approved bill never changes: void it and record it again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_flow', DETAIL = 'approved';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a bill''s version moves by one with each change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_flow', DETAIL = 'version';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- As 0108's, except a bill moving back to approved from part paid or paid (a reversal), with its
-- bill date unchanged, skips the bill-date check: an approved bill dated in a month locked since
-- is still paid, so it must go back too.
CREATE OR REPLACE FUNCTION vendor_bills_open() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_started timestamptz;
BEGIN
  IF NEW.status::text NOT IN ('draft', 'waiting', 'approved') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.bill_date = OLD.bill_date
      AND (NEW.status = OLD.status OR NEW.status::text = 'draft'
        OR (OLD.status::text IN ('part_paid', 'paid') AND NEW.status::text = 'approved')) THEN
    RETURN NEW;
  END IF;
  SELECT s.started_at INTO v_started FROM books_settings s
    WHERE s.organization_id = NEW.organization_id AND s.entity_id = NEW.entity_id
    FOR SHARE;
  IF v_started IS NULL THEN
    RAISE EXCEPTION 'a bill waits for its company''s books to start'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_open',
        DETAIL = 'books_not_started';
  END IF;
  PERFORM ledger_source_open(NEW.organization_id, NEW.entity_id, NEW.bill_date, 'a bill');
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 5. Idempotent: the default rule *Reverse a bill payment* (decision 0084), for every
--    organization with an active owner and no rule for the action yet: any amount, one step,
--    Finance or Owner, all companies, as 0109's. New organizations get it at sign-up
--    (seedDefaultRules reads the catalog). Pre-deploy: `select count(*) from organizations`.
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'finance.bill_payment.reverse'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'finance.bill_payment.reverse', NULL, true, owner_member_id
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
    'Reverse a bill payment',
    jsonb_build_object(
      'action', 'Reverse a bill payment',
      'when', 'Any amount',
      'approvedBy', 'Finance or Owner',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'finance.bill_payment.reverse',
      'version', 1,
      'migration', '0113_bill_payment_reversals_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key IN ('finance', 'owner')
  AND r.is_system;
