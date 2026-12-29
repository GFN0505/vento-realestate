-- Finance slice 9 PR 1 (plan §3 `0111`, decisions 0062, 0083 and 0084): the guards for bill
-- payments and their WHT lines, the rewritten source-event check, `approved → paid` in one
-- payment, the vendor's declared-on backfill and check, and the WHT rule changes for the 2026
-- Regulations. Each function sets its search_path, reads only rows of NEW's (or OLD's)
-- organization and raises check_violation naming its guard in CONSTRAINT (isGuardViolation tells
-- them apart); DETAIL says which rule. The services check first under the same locks, so these
-- only stop a raw write or a forgotten path. The two payment tables are new and empty.

-- The new source posts `paid` (and, with decision 0084, its mirror `reversed`, already a mirror
-- event). 0110 added and committed `bill_payment`. Re-added NOT VALID and then validated, as 0108
-- did: ACCESS EXCLUSIVE on journal_entries until the migrator commits, the validating scan
-- included. Pre-deploy: `select count(*) from journal_entries`. Same text as the schema's.
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_event" CHECK (("journal_entries"."source_type"::text, "journal_entries"."event"::text) in (('receipt', 'recorded'), ('receipt', 'reversed'), ('receipt', 'reversed_covered'), ('refund', 'due'), ('refund_payment', 'paid'), ('grn', 'received'), ('grn', 'reversed'), ('grn', 'reversed_covered'), ('opening_position', 'imported'), ('opening_position', 'undone'), ('opening_position', 'undone_covered'), ('opening_balance', 'posted'), ('manual_journal', 'posted'), ('manual_journal', 'reversed'), ('fx_revaluation', 'posted'), ('opening_revaluation', 'posted'), ('vendor_bill', 'recorded'), ('vendor_bill', 'voided'), ('bill_payment', 'paid'), ('bill_payment', 'reversed'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint

-- A payment is dated where a record may be (0103's ledger_source_open: not in a locked month, not
-- on or before the start), only for a company whose books have started, and never before its
-- bill date. The bill date itself may since be in a locked month (0108): it is still paid.
CREATE FUNCTION bill_payments_open() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_started timestamptz;
  v_bill_date date;
BEGIN
  SELECT s.started_at INTO v_started FROM books_settings s
    WHERE s.organization_id = NEW.organization_id AND s.entity_id = NEW.entity_id
    FOR SHARE;
  IF v_started IS NULL THEN
    RAISE EXCEPTION 'a payment waits for its company''s books to start'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_open',
        DETAIL = 'books_not_started';
  END IF;
  PERFORM ledger_source_open(NEW.organization_id, NEW.entity_id, NEW.paid_on, 'a payment');
  SELECT b.bill_date INTO v_bill_date FROM vendor_bills b
    WHERE b.organization_id = NEW.organization_id AND b.id = NEW.bill_id;
  IF NEW.paid_on < v_bill_date THEN
    RAISE EXCEPTION 'a payment is dated on or after its bill date, %', v_bill_date
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_open',
        DETAIL = 'paid_before_bill';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bill_payments_open
  BEFORE INSERT ON bill_payments
  FOR EACH ROW EXECUTE FUNCTION bill_payments_open();
--> statement-breakpoint

-- Payments and their WHT lines are never changed or removed: a wrong one is reversed by a row of
-- its own (decision 0084, PR 3).
CREATE FUNCTION bill_payments_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: reverse the payment instead', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_append_only',
      DETAIL = lower(TG_OP);
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bill_payments_append_only
  BEFORE UPDATE OR DELETE ON bill_payments
  FOR EACH ROW EXECUTE FUNCTION bill_payments_append_only();
--> statement-breakpoint
CREATE TRIGGER bill_payments_no_truncate
  BEFORE TRUNCATE ON bill_payments
  FOR EACH STATEMENT EXECUTE FUNCTION bill_payments_append_only();
--> statement-breakpoint
CREATE TRIGGER bill_payment_wht_append_only
  BEFORE UPDATE OR DELETE ON bill_payment_wht
  FOR EACH ROW EXECUTE FUNCTION bill_payments_append_only();
--> statement-breakpoint
CREATE TRIGGER bill_payment_wht_no_truncate
  BEFORE TRUNCATE ON bill_payment_wht
  FOR EACH STATEMENT EXECUTE FUNCTION bill_payments_append_only();
--> statement-breakpoint

-- What a payment may pay: an approved or part-paid bill (read FOR SHARE, so a void or another
-- writer waits), of the payment's vendor, from a live bank account (the composite key already
-- ties it to the company and NGN). Slice 11's gateway accounts add `kind = 'bank'` here.
CREATE FUNCTION bill_payments_payable() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b record;
BEGIN
  SELECT v.status::text AS status, v.vendor_id INTO b FROM vendor_bills v
    WHERE v.organization_id = NEW.organization_id AND v.id = NEW.bill_id
    FOR SHARE;
  IF NOT FOUND OR b.status NOT IN ('approved', 'part_paid') THEN
    RAISE EXCEPTION 'only an approved or part-paid bill is paid'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_payable',
        DETAIL = 'bill_not_payable';
  END IF;
  IF b.vendor_id <> NEW.vendor_id THEN
    RAISE EXCEPTION 'a payment pays its bill''s vendor'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_payable',
        DETAIL = 'vendor';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM collection_accounts a
      WHERE a.organization_id = NEW.organization_id AND a.id = NEW.collection_account_id
        AND a.archived_at IS NULL) THEN
    RAISE EXCEPTION 'a payment leaves a live bank account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_payable',
        DETAIL = 'account_unavailable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bill_payments_payable
  BEFORE INSERT ON bill_payments
  FOR EACH ROW EXECUTE FUNCTION bill_payments_payable();
--> statement-breakpoint

-- A payment's bill's payments that are live (PR 3's 0113 replaces this with "no reversal row").
CREATE FUNCTION bill_payments_live(p_org uuid, p_bill uuid)
RETURNS TABLE (id uuid, settled numeric, settles_rest boolean)
LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p.id, p.settled, p.settles_rest FROM bill_payments p
  WHERE p.organization_id = p_org AND p.bill_id = p_bill;
$$;
--> statement-breakpoint

-- At commit, per payment: its WHT is the sum of its lines; it has one line per bill line, each
-- with that line's position, category and before-VAT amount; the bill's live payments settle no
-- more than its total; and a payment that settles the rest takes every line's exact remainder.
CREATE FUNCTION bill_payments_balanced_check(p_org uuid, p_payment uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  p record;
  v_total numeric;
  v_settled numeric;
BEGIN
  SELECT x.bill_id, x.wht_amount, x.settles_rest INTO p FROM bill_payments x
    WHERE x.organization_id = p_org AND x.id = p_payment;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF p.wht_amount <> (SELECT coalesce(sum(w.amount), 0) FROM bill_payment_wht w
      WHERE w.organization_id = p_org AND w.payment_id = p_payment) THEN
    RAISE EXCEPTION 'a payment''s WHT is the sum of its WHT lines'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_balanced',
        DETAIL = 'wht_sum';
  END IF;
  IF EXISTS (SELECT 1 FROM vendor_bill_lines l
      LEFT JOIN bill_payment_wht w ON w.organization_id = l.organization_id
        AND w.payment_id = p_payment AND w.bill_line_id = l.id
      WHERE l.organization_id = p_org AND l.bill_id = p.bill_id
        AND (w.id IS NULL OR w.position <> l.position OR w.category <> l.wht_category
          OR w.line_amount <> l.amount)) THEN
    RAISE EXCEPTION 'a payment has a WHT line for every line of its bill, as the line reads'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_balanced',
        DETAIL = 'lines';
  END IF;
  SELECT b.total INTO v_total FROM vendor_bills b
    WHERE b.organization_id = p_org AND b.id = p.bill_id;
  SELECT coalesce(sum(lp.settled), 0) INTO v_settled FROM bill_payments_live(p_org, p.bill_id) lp;
  IF v_settled > v_total THEN
    RAISE EXCEPTION 'payments settle % of a bill of %', v_settled, v_total
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_balanced',
        DETAIL = 'over_settled';
  END IF;
  IF p.settles_rest AND (v_settled <> v_total OR EXISTS (
      SELECT 1 FROM vendor_bill_lines l
      WHERE l.organization_id = p_org AND l.bill_id = p.bill_id
        AND l.amount <> (SELECT coalesce(sum(w.base), 0) FROM bill_payment_wht w
          JOIN bill_payments_live(p_org, p.bill_id) lp ON lp.id = w.payment_id
          WHERE w.organization_id = p_org AND w.bill_line_id = l.id))) THEN
    RAISE EXCEPTION 'the payment that settles the rest takes each line''s exact remainder'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_balanced',
        DETAIL = 'remainder';
  END IF;
END;
$$;
--> statement-breakpoint
-- One check per payment, not one per WHT line: a 100-line bill would otherwise check the whole
-- payment 100 times at commit. Each check notes, for this transaction only, how many WHT lines
-- it saw; a later row's trigger with the same count has nothing new to check (the lines are
-- append-only, so the same count is the same lines). A line added after a check changes the
-- count and is checked again.
CREATE FUNCTION bill_payments_balanced() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_payment uuid;
  v_key text;
  v_lines text;
BEGIN
  -- Separate branches: each table's NEW has only its own columns.
  IF TG_TABLE_NAME = 'bill_payments' THEN
    v_payment := NEW.id;
  ELSE
    v_payment := NEW.payment_id;
  END IF;
  v_key := 'vento_bill_payments.balanced_' || replace(v_payment::text, '-', '');
  SELECT count(*)::text INTO v_lines FROM bill_payment_wht w
    WHERE w.organization_id = NEW.organization_id AND w.payment_id = v_payment;
  IF current_setting(v_key, true) IS NOT DISTINCT FROM v_lines THEN
    RETURN NULL;
  END IF;
  PERFORM bill_payments_balanced_check(NEW.organization_id, v_payment);
  PERFORM set_config(v_key, v_lines, true);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bill_payments_balanced
  AFTER INSERT ON bill_payments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION bill_payments_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bill_payment_wht_balanced
  AFTER INSERT ON bill_payment_wht
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION bill_payments_balanced();
--> statement-breakpoint

-- At commit, a bill's status follows its live payments (plan §2 rule 13): none → approved; some
-- and less than the total → part paid; the total, with the payment that settled the rest → paid.
-- Any other status (draft, waiting, void) has no payment at all.
CREATE FUNCTION vendor_bills_paid_status_check(p_org uuid, p_bill uuid) RETURNS void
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
    IF EXISTS (SELECT 1 FROM bill_payments x WHERE x.organization_id = p_org
        AND x.bill_id = p_bill) THEN
      RAISE EXCEPTION 'a % bill has no payments', b.status
        USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_paid_status',
          DETAIL = 'status';
    END IF;
    RETURN;
  END IF;
  v_want := CASE
    WHEN v_count = 0 THEN 'approved'
    WHEN v_settled = b.total AND v_rest THEN 'paid'
    WHEN v_settled < b.total AND NOT v_rest THEN 'part_paid'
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
CREATE FUNCTION vendor_bills_paid_status() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'vendor_bills' THEN
    PERFORM vendor_bills_paid_status_check(NEW.organization_id, NEW.id);
  ELSE
    PERFORM vendor_bills_paid_status_check(NEW.organization_id, NEW.bill_id);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER vendor_bills_paid_status
  AFTER UPDATE ON vendor_bills
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION vendor_bills_paid_status();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bill_payments_paid_status
  AFTER INSERT ON bill_payments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION vendor_bills_paid_status();
--> statement-breakpoint

-- At commit, a payment has its entry (plan §5 "The source"): the `bill_payment` / `paid` link
-- names a posted entry of the payment's company, dated its paid-on day, that debits trade
-- payables the amount settled for the vendor, credits the bank account's own ledger account what
-- left the bank, and credits each authority's WHT role (2310 the NRS, 2315 the states) its own
-- WHT lines' total, every WHT line naming the vendor. An entry for a payment that isn't there
-- is refused the same way, so neither commits without the other.
CREATE FUNCTION bill_payments_posted_check(p_org uuid, p_payment uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  p record;
  e record;
BEGIN
  SELECT x.entity_id, x.vendor_id, x.paid_on, x.collection_account_id, x.settled,
      x.bank_amount, x.wht_amount
    INTO p FROM bill_payments x WHERE x.organization_id = p_org AND x.id = p_payment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a bill payment entry names a payment'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_posted',
        DETAIL = 'no_payment';
  END IF;
  SELECT j.id, j.entity_id, j.entry_date INTO e
    FROM posting_links l
    JOIN journal_entries j ON j.organization_id = l.organization_id AND j.id = l.entry_id
    WHERE l.organization_id = p_org AND l.source_type::text = 'bill_payment'
      AND l.source_id = p_payment AND l.event::text = 'paid' AND l.outcome::text = 'posted';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a payment commits only with its posted entry'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_posted',
        DETAIL = 'no_entry';
  END IF;
  IF e.entity_id <> p.entity_id OR e.entry_date <> p.paid_on THEN
    RAISE EXCEPTION 'a payment''s entry is in its company, dated its paid-on day'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_posted',
        DETAIL = 'entry_header';
  END IF;
  IF p.settled <> (SELECT coalesce(sum(jl.debit - jl.credit), 0) FROM journal_lines jl
      JOIN ledger_posting_roles r ON r.organization_id = jl.organization_id
        AND r.account_id = jl.account_id AND r.role::text = 'trade_payables'
      WHERE jl.organization_id = p_org AND jl.entry_id = e.id
        AND jl.contact_id = p.vendor_id) THEN
    RAISE EXCEPTION 'a payment''s entry debits trade payables the amount settled'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_posted',
        DETAIL = 'payables';
  END IF;
  IF p.bank_amount <> (SELECT coalesce(sum(jl.credit - jl.debit), 0) FROM journal_lines jl
      JOIN ledger_accounts a ON a.organization_id = jl.organization_id AND a.id = jl.account_id
      WHERE jl.organization_id = p_org AND jl.entry_id = e.id
        AND a.collection_account_id = p.collection_account_id) THEN
    RAISE EXCEPTION 'a payment''s entry credits its bank account what left the bank'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_posted',
        DETAIL = 'bank';
  END IF;
  -- Each authority's own total, for the vendor: the NRS's 2310 and the states' 2315 never mix.
  IF EXISTS (
    SELECT 1 FROM (VALUES ('nrs', 'wht_payable_federal'), ('state', 'wht_payable_state'))
        AS k(authority, role)
      WHERE (SELECT coalesce(sum(w.amount), 0) FROM bill_payment_wht w
          WHERE w.organization_id = p_org AND w.payment_id = p_payment
            AND w.authority::text = k.authority)
        <> (SELECT coalesce(sum(jl.credit - jl.debit), 0) FROM journal_lines jl
          JOIN ledger_posting_roles r ON r.organization_id = jl.organization_id
            AND r.account_id = jl.account_id AND r.role::text = k.role
          WHERE jl.organization_id = p_org AND jl.entry_id = e.id
            AND jl.contact_id = p.vendor_id)) THEN
    RAISE EXCEPTION 'a payment''s entry credits each authority''s WHT payable its WHT'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_posted',
        DETAIL = 'wht';
  END IF;
  IF EXISTS (SELECT 1 FROM journal_lines jl
      JOIN ledger_posting_roles r ON r.organization_id = jl.organization_id
        AND r.account_id = jl.account_id
        AND r.role::text IN ('wht_payable_federal', 'wht_payable_state')
      WHERE jl.organization_id = p_org AND jl.entry_id = e.id
        AND jl.contact_id IS DISTINCT FROM p.vendor_id) THEN
    RAISE EXCEPTION 'a payment''s WHT lines name its vendor'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_posted',
        DETAIL = 'wht_contact';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION bill_payments_posted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'bill_payments' THEN
    PERFORM bill_payments_posted_check(NEW.organization_id, NEW.id);
  ELSIF NEW.event::text = 'paid' THEN
    PERFORM bill_payments_posted_check(NEW.organization_id, NEW.source_id);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER bill_payments_posted
  AFTER INSERT ON bill_payments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION bill_payments_posted();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_bill_payment
  AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.source_type::text = 'bill_payment')
  EXECUTE FUNCTION bill_payments_posted();
--> statement-breakpoint

-- As 0108's, plus `approved → paid`: a bill paid in one payment moves once (slice 8 §12).
-- Replaced in place: the triggers keep calling it.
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
      ('approved', 'part_paid'), ('part_paid', 'paid'), ('approved', 'paid')) THEN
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
      OR NEW.approved_by_user_id IS DISTINCT FROM OLD.approved_by_user_id)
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

-- 0109's guard covered `approved → part_paid` and `→ paid` already; nothing to change there.

-- The WHT rules for the Deduction of Tax at Source (Withholding) Regulations 2026 (signed 30 Nov
-- 2026, in force 1 Jan 2027), Vento-wide, idempotent as 0108, unverified (verified_at null) until
-- the accountant reads the gazette (spec Q15, plan §3 and §12). Decision 0083: the monthly limit
-- is the paying small company's, per vendor; a vendor that declared itself a small company, with a
-- tax ID, multiplies its WHT by `wht.small_supplier_multiplier`. The rate rows run on into 2027.
--
-- 1. The 2024 limit ends when the 2026 Regulations begin (0041's guard lets an open row's end be
--    set once; a rerun finds it set and changes nothing).
UPDATE statutory_rules SET effective_to = DATE '2027-01-01', updated_at = now()
WHERE code = 'wht.small_business_monthly_limit' AND jurisdiction = 'NG'
  AND effective_from = DATE '2025-01-01' AND effective_to IS NULL;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.small_business_monthly_limit', 'NG', 8000000.0000, 'naira', DATE '2027-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2026 (signed 30 Nov 2026, in force 1 Jan 2027), as announced by the Federal Ministry of Finance: a small company paying a supplier with a valid Tax ID deducts no WHT while the month''s payments to that supplier stay within this. Needs confirmation against the gazette.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.small_business_monthly_limit' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2027-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, effective_to, source)
SELECT 'wht.small_supplier_multiplier', 'NG', 1.0000, 'multiplier', DATE '2025-01-01',
  DATE '2027-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024 (gazetted 2 Oct 2024, effective 1 Jan 2025): no exemption for a small supplier found in the text or commentary, so WHT is unchanged. Needs confirmation.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.small_supplier_multiplier' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.small_supplier_multiplier', 'NG', 0.0000, 'multiplier', DATE '2027-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2026 (signed 30 Nov 2026, in force 1 Jan 2027), Federal Ministry of Finance release: payments to a small company with a valid Tax ID and an appropriate self-declaration as a small company are exempt. Needs confirmation against the gazette, and the declaration''s form.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.small_supplier_multiplier' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2027-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint

-- A vendor ticked *Small business* before 0083 has declared itself a small company on the Lagos
-- day it was last changed (internal organizations only today; pre-deploy: `select count(*) from
-- vendor_profiles where small_business`). Then the tick and the day go together, checked NOT
-- VALID and validated (vendor_profiles is one row per vendor, so the scan is short).
UPDATE vendor_profiles SET small_company_declared_on = (updated_at AT TIME ZONE 'Africa/Lagos')::date
WHERE small_business AND small_company_declared_on IS NULL;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD CONSTRAINT "vendor_profiles_small_declared" CHECK ("vendor_profiles"."small_business" = ("vendor_profiles"."small_company_declared_on" is not null)) NOT VALID;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" VALIDATE CONSTRAINT "vendor_profiles_small_declared";
