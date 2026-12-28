-- Finance slice 8 PR 1 (plan §3 `0108`, decisions 0079–0081): the guards for vendor bills and
-- vendor tax details, the WHT rules, the accrued-expenses mapping and the default *Approve a bill*
-- rule. Each function sets its search_path, reads only rows of NEW's (or OLD's) organization and
-- raises check_violation naming its guard in CONSTRAINT (isGuardViolation tells them apart);
-- DETAIL says which rule, for tests and logs. The services check first under the same locks, so
-- these only stop a raw write or a forgotten path. The three bill tables are new and empty.

-- The new ledger source posts `recorded` and its void mirror `voided` (0107 added and committed
-- the enum values); `voided` joins the mirror events, so it always names the entry it mirrors.
-- Both checks are re-added NOT VALID and then validated, as 0105 did. The DROP and ADD take
-- ACCESS EXCLUSIVE on journal_entries, and the migrator runs every pending migration in one
-- transaction, so the table can be neither read nor written until it commits, the validating
-- scans included. Pre-deploy: `select count(*) from journal_entries` gives the scans' size. Same
-- text as the schema's (SOURCE_EVENT_PAIRS, MIRROR_EVENTS), so drizzle sees no drift.
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_event" CHECK (("journal_entries"."source_type"::text, "journal_entries"."event"::text) in (('receipt', 'recorded'), ('receipt', 'reversed'), ('receipt', 'reversed_covered'), ('refund', 'due'), ('refund_payment', 'paid'), ('grn', 'received'), ('grn', 'reversed'), ('grn', 'reversed_covered'), ('opening_position', 'imported'), ('opening_position', 'undone'), ('opening_position', 'undone_covered'), ('opening_balance', 'posted'), ('manual_journal', 'posted'), ('manual_journal', 'reversed'), ('fx_revaluation', 'posted'), ('opening_revaluation', 'posted'), ('vendor_bill', 'recorded'), ('vendor_bill', 'voided'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_mirror_names_original";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_mirror_names_original" CHECK (("journal_entries"."event"::text in ('reversed', 'undone', 'voided')) = ("journal_entries"."reverses_entry_id" is not null)) NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_mirror_names_original";
--> statement-breakpoint
-- A bill is dated where a record may be (0103's ledger_source_open: refused in a locked month or
-- on or before the start, with its hint), and only for a company whose books have started (Q1).
-- Checked when a bill is written, when its bill date moves, and when it is sent or approved. A
-- bill moving back to draft, being voided or (slice 9) being paid keeps its date unchecked: an
-- approved bill in a month locked since is still paid and voided (the void posts on its own day).
CREATE FUNCTION vendor_bills_open() RETURNS trigger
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
      AND (NEW.status = OLD.status OR NEW.status::text = 'draft') THEN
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
CREATE TRIGGER vendor_bills_open
  BEFORE INSERT OR UPDATE OF bill_date, status ON vendor_bills
  FOR EACH ROW EXECUTE FUNCTION vendor_bills_open();
--> statement-breakpoint
-- A bill is never removed (its number is used) and its identity never changes. Status moves only
-- draft → waiting → approved, waiting → draft (rejected, expired or cancelled), draft, waiting or
-- approved → void, and (slice 9) approved → part_paid → paid. From approval on, only the status,
-- the void fields and who changed it last move. A void bill never changes. Every change moves the
-- version by exactly one.
CREATE FUNCTION vendor_bills_flow() RETURNS trigger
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
      ('approved', 'part_paid'), ('part_paid', 'paid')) THEN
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
CREATE TRIGGER vendor_bills_flow
  BEFORE UPDATE OR DELETE ON vendor_bills
  FOR EACH ROW EXECUTE FUNCTION vendor_bills_flow();
--> statement-breakpoint
CREATE TRIGGER vendor_bills_no_truncate
  BEFORE TRUNCATE ON vendor_bills
  FOR EACH STATEMENT EXECUTE FUNCTION vendor_bills_flow();
--> statement-breakpoint
-- Lines and what they take change only while their bill is a draft. The one exception is the
-- approving transaction (PR 2's approve): it sets each `po` line's and each take's cleared value
-- once, null to a value, and nothing else, only once the bill has been approved in this very
-- transaction (approved_at = now(), the transaction's start). Never while it is waiting.
CREATE FUNCTION vendor_bill_lines_draft_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_org uuid;
  v_bill uuid;
  b record;
  v_clearing boolean := false;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION '% is never truncated', TG_TABLE_NAME
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_draft_only',
        DETAIL = 'truncate';
  END IF;
  IF TG_OP = 'DELETE' THEN
    v_org := OLD.organization_id;
    v_bill := OLD.bill_id;
  ELSE
    v_org := NEW.organization_id;
    v_bill := NEW.bill_id;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.organization_id <> OLD.organization_id OR NEW.bill_id <> OLD.bill_id
      OR NEW.entity_id <> OLD.entity_id THEN
      RAISE EXCEPTION 'a line stays on its bill'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_draft_only',
          DETAIL = 'moved';
    END IF;
    -- Only cleared_ngn moved, from nothing to a value: the approval's write.
    v_clearing := OLD.cleared_ngn IS NULL AND NEW.cleared_ngn IS NOT NULL
      AND (to_jsonb(NEW) - 'cleared_ngn' - 'updated_at')
        = (to_jsonb(OLD) - 'cleared_ngn' - 'updated_at');
  END IF;
  SELECT v.status::text AS status, v.approved_at INTO b FROM vendor_bills v
    WHERE v.organization_id = v_org AND v.id = v_bill;
  IF NOT FOUND THEN
    -- The foreign key refuses an insert; a delete of an orphan can't happen.
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  -- PR 2's approveBill must set the bill's approved_at to now() (sql`now()`, the transaction's
  -- start), not a JavaScript Date, in the same transaction before it writes the cleared values.
  IF v_clearing AND b.status = 'approved' AND b.approved_at = now() THEN
    RETURN NEW;
  END IF;
  IF b.status <> 'draft' THEN
    RAISE EXCEPTION 'a bill''s lines change only while it is a draft (this one is %)', b.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_draft_only',
        DETAIL = 'not_draft';
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.cleared_ngn IS NOT NULL THEN
    RAISE EXCEPTION 'a draft''s lines clear nothing yet'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_draft_only',
        DETAIL = 'cleared';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vendor_bill_lines_draft_only
  BEFORE INSERT OR UPDATE OR DELETE ON vendor_bill_lines
  FOR EACH ROW EXECUTE FUNCTION vendor_bill_lines_draft_only();
--> statement-breakpoint
CREATE TRIGGER vendor_bill_lines_no_truncate
  BEFORE TRUNCATE ON vendor_bill_lines
  FOR EACH STATEMENT EXECUTE FUNCTION vendor_bill_lines_draft_only();
--> statement-breakpoint
CREATE TRIGGER vendor_bill_receipt_lines_draft_only
  BEFORE INSERT OR UPDATE OR DELETE ON vendor_bill_receipt_lines
  FOR EACH ROW EXECUTE FUNCTION vendor_bill_lines_draft_only();
--> statement-breakpoint
CREATE TRIGGER vendor_bill_receipt_lines_no_truncate
  BEFORE TRUNCATE ON vendor_bill_receipt_lines
  FOR EACH STATEMENT EXECUTE FUNCTION vendor_bill_lines_draft_only();
--> statement-breakpoint
-- What a line may point at (plan §2 rules 4–6):
-- * `po`: a line of the bill's PO, which is the bill's vendor's and in its company; same project
--   and phase as the PO line; the PO rate copied.
-- * a project (on `project` and `account` lines) is in the bill's company (the composite key
--   checks this too; said here for the words).
-- * `account`: live, on in the company, not a control account, not the
--   `accumulated_depreciation` role's (1690, a contra account), and an expense or one of
--   BILL_ACCOUNT_SUBTYPES (prepayment, land held, property under development, fixed asset); an
--   account that requires a project, or any property under development, has one.
-- * `old_books`: the account the organization's `accrued_expenses` role names (2110).
CREATE FUNCTION vendor_bill_lines_check() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b record;
  pl record;
  a record;
  v_on boolean;
BEGIN
  SELECT v.entity_id, v.vendor_id, v.purchase_order_id INTO b FROM vendor_bills v
    WHERE v.organization_id = NEW.organization_id AND v.id = NEW.bill_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NEW.kind::text = 'po' THEN
    SELECT l.purchase_order_id, l.project_id, l.phase_id, l.rate, o.vendor_id, o.entity_id
      INTO pl
      FROM purchase_order_lines l
      JOIN purchase_orders o ON o.organization_id = l.organization_id AND o.id = l.purchase_order_id
      WHERE l.organization_id = NEW.organization_id AND l.id = NEW.purchase_order_line_id;
    IF NOT FOUND OR b.purchase_order_id IS DISTINCT FROM pl.purchase_order_id THEN
      RAISE EXCEPTION 'a PO line on a bill is a line of the bill''s PO'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_check',
          DETAIL = 'po_line';
    END IF;
    IF pl.vendor_id <> b.vendor_id OR pl.entity_id <> b.entity_id THEN
      RAISE EXCEPTION 'a bill''s PO is its vendor''s, in its company'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_check',
          DETAIL = 'po_other';
    END IF;
    IF NEW.project_id <> pl.project_id OR NEW.phase_id <> pl.phase_id
      OR NEW.po_rate <> pl.rate THEN
      RAISE EXCEPTION 'a PO line keeps the PO line''s project, phase and rate'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_check',
          DETAIL = 'po_copy';
    END IF;
  END IF;
  IF NEW.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects p
      WHERE p.organization_id = NEW.organization_id AND p.id = NEW.project_id
        AND p.entity_id = b.entity_id) THEN
    RAISE EXCEPTION 'a bill line''s project is in the bill''s company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_check',
        DETAIL = 'project_other_company';
  END IF;
  IF NEW.kind::text IN ('account', 'old_books') THEN
    SELECT x.class::text AS class, x.subtype::text AS subtype, x.is_control, x.archived_at,
        x.required_dimensions INTO a
      FROM ledger_accounts x
      WHERE x.organization_id = NEW.organization_id AND x.id = NEW.account_id;
    SELECT c.switched_off_at IS NULL INTO v_on FROM ledger_account_companies c
      WHERE c.organization_id = NEW.organization_id AND c.entity_id = b.entity_id
        AND c.account_id = NEW.account_id;
    IF a.archived_at IS NOT NULL OR v_on IS NOT TRUE THEN
      RAISE EXCEPTION 'a bill line''s account is live and on in the bill''s company'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_check',
          DETAIL = 'account_off';
    END IF;
    IF NEW.kind::text = 'old_books' THEN
      IF NOT EXISTS (SELECT 1 FROM ledger_posting_roles r
          WHERE r.organization_id = NEW.organization_id AND r.role::text = 'accrued_expenses'
            AND r.account_id = NEW.account_id) THEN
        RAISE EXCEPTION 'an old-books line clears the accrued expenses account'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_check',
            DETAIL = 'old_books_account';
      END IF;
    ELSE
      IF a.is_control OR NOT (a.class = 'expense' OR a.subtype IN ('prepayment', 'land_held',
          'property_under_development', 'fixed_asset'))
        OR EXISTS (SELECT 1 FROM ledger_posting_roles r
          WHERE r.organization_id = NEW.organization_id
            AND r.role::text = 'accumulated_depreciation' AND r.account_id = NEW.account_id) THEN
        RAISE EXCEPTION 'a bill can''t post to this account'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_check',
            DETAIL = 'account_not_allowed';
      END IF;
      IF ('project'::ledger_dimension = ANY (a.required_dimensions)
          OR a.subtype = 'property_under_development') AND NEW.project_id IS NULL THEN
        RAISE EXCEPTION 'this account needs a project'
          USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_lines_check',
            DETAIL = 'account_needs_project';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vendor_bill_lines_check
  BEFORE INSERT OR UPDATE ON vendor_bill_lines
  FOR EACH ROW EXECUTE FUNCTION vendor_bill_lines_check();
--> statement-breakpoint
-- What a PO line takes from a delivery (decision 0079): a live delivery of the bill's vendor, in
-- its company, on the line's PO line; and across bills that aren't void, never more than the
-- delivery accepted. An advisory lock per delivery line makes a second taker wait for the first to
-- commit, then count it (the services also hold the PO FOR UPDATE).
CREATE FUNCTION vendor_bill_receipt_lines_check() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b record;
  bl record;
  d record;
  v_taken numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor-bill-take:' || NEW.goods_receipt_line_id::text, 0));
  SELECT v.entity_id, v.vendor_id INTO b FROM vendor_bills v
    WHERE v.organization_id = NEW.organization_id AND v.id = NEW.bill_id;
  SELECT l.kind::text AS kind, l.purchase_order_line_id INTO bl FROM vendor_bill_lines l
    WHERE l.organization_id = NEW.organization_id AND l.id = NEW.bill_line_id;
  IF bl.kind IS DISTINCT FROM 'po' OR bl.purchase_order_line_id <> NEW.purchase_order_line_id THEN
    RAISE EXCEPTION 'a take belongs to a PO line on the bill, for that PO line'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_receipt_lines_check',
        DETAIL = 'bill_line';
  END IF;
  SELECT gl.receipt_id, gl.purchase_order_line_id, gl.quantity_accepted, g.entity_id,
      g.vendor_id, g.reversed_at INTO d
    FROM goods_receipt_lines gl
    JOIN goods_receipts g ON g.organization_id = gl.organization_id AND g.id = gl.receipt_id
    WHERE gl.organization_id = NEW.organization_id AND gl.id = NEW.goods_receipt_line_id;
  IF NOT FOUND OR d.receipt_id <> NEW.goods_receipt_id
    OR d.purchase_order_line_id <> NEW.purchase_order_line_id THEN
    RAISE EXCEPTION 'a take names a delivery line of its receipt, on its PO line'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_receipt_lines_check',
        DETAIL = 'delivery';
  END IF;
  IF d.entity_id <> b.entity_id OR d.vendor_id <> b.vendor_id THEN
    RAISE EXCEPTION 'a bill takes only its vendor''s deliveries in its company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_receipt_lines_check',
        DETAIL = 'delivery_other';
  END IF;
  IF d.reversed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a reversed delivery can''t be billed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_receipt_lines_check',
        DETAIL = 'reversed';
  END IF;
  SELECT coalesce(sum(t.quantity), 0) INTO v_taken
    FROM vendor_bill_receipt_lines t
    JOIN vendor_bills v ON v.organization_id = t.organization_id AND v.id = t.bill_id
    WHERE t.organization_id = NEW.organization_id
      AND t.goods_receipt_line_id = NEW.goods_receipt_line_id
      AND t.id <> NEW.id AND v.status::text <> 'void';
  IF v_taken + NEW.quantity > d.quantity_accepted THEN
    RAISE EXCEPTION 'bills take % of a delivery that accepted %', v_taken + NEW.quantity,
      d.quantity_accepted
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_receipt_lines_check',
        DETAIL = 'over_received';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vendor_bill_receipt_lines_check
  BEFORE INSERT OR UPDATE ON vendor_bill_receipt_lines
  FOR EACH ROW EXECUTE FUNCTION vendor_bill_receipt_lines_check();
--> statement-breakpoint
-- At commit, per delivery line a take touched: the 2120 value approved bills clear is never more
-- than the delivery's value, and is all of it once they have taken all it accepted (0079: the
-- finishing part takes the exact remainder, so 2120 nets to zero per delivery line).
CREATE FUNCTION vendor_bill_receipt_lines_cleared() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  d record;
  s record;
BEGIN
  SELECT gl.quantity_accepted, gl.value INTO d FROM goods_receipt_lines gl
    WHERE gl.organization_id = NEW.organization_id AND gl.id = NEW.goods_receipt_line_id;
  SELECT coalesce(sum(t.quantity), 0) AS quantity, coalesce(sum(t.cleared_ngn), 0) AS cleared
    INTO s
    FROM vendor_bill_receipt_lines t
    JOIN vendor_bills v ON v.organization_id = t.organization_id AND v.id = t.bill_id
    WHERE t.organization_id = NEW.organization_id
      AND t.goods_receipt_line_id = NEW.goods_receipt_line_id
      AND t.cleared_ngn IS NOT NULL AND v.status::text IN ('approved', 'part_paid', 'paid');
  IF s.cleared > d.value OR (s.quantity = d.quantity_accepted AND s.cleared <> d.value) THEN
    RAISE EXCEPTION 'bills clear % of a delivery line worth %', s.cleared, d.value
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bill_receipt_lines_check',
        DETAIL = 'cleared';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER vendor_bill_receipt_lines_cleared_value
  AFTER INSERT OR UPDATE OF cleared_ngn ON vendor_bill_receipt_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.cleared_ngn IS NOT NULL)
  EXECUTE FUNCTION vendor_bill_receipt_lines_cleared();
--> statement-breakpoint
-- A delivery a bill takes isn't reversed (belt and braces for the service's isBilled, which says
-- "GRN-0003 is billed on BILL-0001. Void the bill first.").
CREATE FUNCTION goods_receipts_not_billed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM vendor_bill_receipt_lines t
      JOIN vendor_bills v ON v.organization_id = t.organization_id AND v.id = t.bill_id
      WHERE t.organization_id = NEW.organization_id AND t.goods_receipt_id = NEW.id
        AND v.status::text <> 'void') THEN
    RAISE EXCEPTION 'this delivery is on a bill: void the bill first'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipts_not_billed',
        DETAIL = 'billed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER goods_receipts_not_billed
  BEFORE UPDATE OF reversed_at ON goods_receipts
  FOR EACH ROW
  WHEN (OLD.reversed_at IS NULL AND NEW.reversed_at IS NOT NULL)
  EXECUTE FUNCTION goods_receipts_not_billed();
--> statement-breakpoint
-- At commit, a bill's totals are its lines' (plan §2 rules 7–8): at least one line; subtotal and
-- VAT the sums of the lines'; each line's VAT 0 or round(amount × rate / 100, 2) at the bill's VAT
-- rate, and 0 on every line without one; old-books lines carry no VAT. The table's check keeps
-- total = subtotal + VAT + rounding and the rounding under ₦1.00.
CREATE FUNCTION vendor_bills_totals_check(p_org uuid, p_bill uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b record;
  s record;
BEGIN
  SELECT v.subtotal, v.vat_amount, v.vat_rate INTO b FROM vendor_bills v
    WHERE v.organization_id = p_org AND v.id = p_bill;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT count(*) AS lines, coalesce(sum(l.amount), 0) AS amount,
      coalesce(sum(l.vat_amount), 0) AS vat,
      count(*) FILTER (WHERE l.vat_amount <> 0 AND (b.vat_rate IS NULL
        OR l.kind::text = 'old_books'
        OR l.vat_amount <> round(l.amount * b.vat_rate / 100, 2))) AS bad_vat
    INTO s
    FROM vendor_bill_lines l WHERE l.organization_id = p_org AND l.bill_id = p_bill;
  IF s.lines = 0 THEN
    RAISE EXCEPTION 'a bill has at least one line'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_totals', DETAIL = 'no_lines';
  END IF;
  IF s.bad_vat > 0 THEN
    RAISE EXCEPTION 'a bill line''s VAT is none or the bill''s rate on its amount'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_totals', DETAIL = 'line_vat';
  END IF;
  IF s.amount <> b.subtotal OR s.vat <> b.vat_amount THEN
    RAISE EXCEPTION 'a bill''s subtotal and VAT are its lines'' (% and %, lines % and %)',
      b.subtotal, b.vat_amount, s.amount, s.vat
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_totals', DETAIL = 'totals';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION vendor_bills_totals() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'vendor_bills' THEN
    PERFORM vendor_bills_totals_check(NEW.organization_id, NEW.id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM vendor_bills_totals_check(OLD.organization_id, OLD.bill_id);
  ELSE
    PERFORM vendor_bills_totals_check(NEW.organization_id, NEW.bill_id);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER vendor_bills_totals
  AFTER INSERT OR UPDATE ON vendor_bills
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION vendor_bills_totals();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER vendor_bill_lines_totals
  AFTER INSERT OR UPDATE OR DELETE ON vendor_bill_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION vendor_bills_totals();
--> statement-breakpoint
-- At commit, an approved bill has its entry and a voided one its mirror (plan §5): the
-- `vendor_bill` / `recorded` link names a posted entry of the bill's company, dated the bill
-- date, whose trade payables lines for the vendor net to a credit of the bill's total (a negative
-- rounding nets inside it). A bill voided after approval has a `voided` link whose entry mirrors
-- that one. A bill entry for a bill that isn't approved is refused the same way, so neither
-- commits without the other.
CREATE FUNCTION vendor_bills_posted_check(p_org uuid, p_bill uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b record;
  e record;
  m record;
  v_payables uuid;
  v_net numeric;
BEGIN
  SELECT v.entity_id, v.vendor_id, v.bill_date, v.total, v.approved_at, v.status::text AS status
    INTO b FROM vendor_bills v WHERE v.organization_id = p_org AND v.id = p_bill;
  IF NOT FOUND OR b.approved_at IS NULL THEN
    IF EXISTS (SELECT 1 FROM journal_entries j WHERE j.organization_id = p_org
        AND j.source_type::text = 'vendor_bill' AND j.source_id = p_bill) THEN
      RAISE EXCEPTION 'only an approved bill posts'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_posted',
          DETAIL = 'not_approved';
    END IF;
    RETURN;
  END IF;
  SELECT j.id, j.entity_id, j.entry_date INTO e
    FROM posting_links p
    JOIN journal_entries j ON j.organization_id = p.organization_id AND j.id = p.entry_id
    WHERE p.organization_id = p_org AND p.source_type::text = 'vendor_bill'
      AND p.source_id = p_bill AND p.event::text = 'recorded' AND p.outcome::text = 'posted';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'an approved bill commits only with its posted entry'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_posted', DETAIL = 'no_entry';
  END IF;
  IF e.entity_id <> b.entity_id OR e.entry_date <> b.bill_date THEN
    RAISE EXCEPTION 'a bill''s entry is in its company, dated its bill date'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_posted',
        DETAIL = 'entry_header';
  END IF;
  SELECT r.account_id INTO v_payables FROM ledger_posting_roles r
    WHERE r.organization_id = p_org AND r.role::text = 'trade_payables';
  SELECT coalesce(sum(l.credit - l.debit), 0) INTO v_net FROM journal_lines l
    WHERE l.organization_id = p_org AND l.entry_id = e.id AND l.account_id = v_payables
      AND l.contact_id = b.vendor_id;
  IF v_net <> b.total THEN
    RAISE EXCEPTION 'a bill''s entry credits trade payables its total, % (it credits %)',
      b.total, v_net
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_posted',
        DETAIL = 'payables';
  END IF;
  IF b.status = 'void' THEN
    SELECT j.reverses_entry_id INTO m
      FROM posting_links p
      JOIN journal_entries j ON j.organization_id = p.organization_id AND j.id = p.entry_id
      WHERE p.organization_id = p_org AND p.source_type::text = 'vendor_bill'
        AND p.source_id = p_bill AND p.event::text = 'voided' AND p.outcome::text = 'posted';
    IF NOT FOUND OR m.reverses_entry_id IS DISTINCT FROM e.id THEN
      RAISE EXCEPTION 'a bill voided after approval commits only with the mirror of its entry'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_posted',
          DETAIL = 'no_mirror';
    END IF;
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION vendor_bills_posted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'vendor_bills' THEN
    PERFORM vendor_bills_posted_check(NEW.organization_id, NEW.id);
  ELSE
    PERFORM vendor_bills_posted_check(NEW.organization_id, NEW.source_id);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER vendor_bills_posted
  AFTER INSERT OR UPDATE ON vendor_bills
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.approved_at IS NOT NULL)
  EXECUTE FUNCTION vendor_bills_posted();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_vendor_bill
  AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.source_type::text = 'vendor_bill')
  EXECUTE FUNCTION vendor_bills_posted();
--> statement-breakpoint
-- A sealed tax ID belongs to a person (decision 0081): a company's TIN stays on its contact
-- (contacts_tin_company_only). A contact holding a sealed tax ID can't become a company until it
-- is removed ("Remove Ade Okafor's NIN before making them a company."). HINT carries the form held,
-- so the service words a race without querying inside the failed statement's transaction.
CREATE FUNCTION vendor_profiles_tax_id() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_form text;
BEGIN
  IF TG_TABLE_NAME = 'vendor_profiles' THEN
    IF NEW.tax_id_ciphertext IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contacts c
        WHERE c.organization_id = NEW.organization_id AND c.id = NEW.contact_id
          AND c.kind::text = 'individual') THEN
      RAISE EXCEPTION 'only a person''s tax ID is sealed; a company''s TIN is on its contact'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_profiles_tax_id',
          DETAIL = 'company';
    END IF;
  ELSIF NEW.kind::text = 'company' THEN
    SELECT p.tax_id_form::text INTO v_form FROM vendor_profiles p
      WHERE p.organization_id = NEW.organization_id AND p.contact_id = NEW.id
        AND p.tax_id_ciphertext IS NOT NULL;
    IF FOUND THEN
      RAISE EXCEPTION 'remove the person''s tax ID before making them a company'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_profiles_tax_id',
          DETAIL = 'tax_id_held', HINT = coalesce(v_form, 'tax_id');
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vendor_profiles_tax_id
  BEFORE INSERT OR UPDATE OF tax_id_ciphertext, contact_id ON vendor_profiles
  FOR EACH ROW EXECUTE FUNCTION vendor_profiles_tax_id();
--> statement-breakpoint
CREATE TRIGGER contacts_vendor_tax_id
  BEFORE UPDATE OF kind ON contacts
  FOR EACH ROW
  WHEN (NEW.kind IS DISTINCT FROM OLD.kind)
  EXECUTE FUNCTION vendor_profiles_tax_id();
--> statement-breakpoint
-- The WHT rules (plan §3 rule 11, §12), Vento-wide, idempotent as 0041 and 0062, unverified
-- (verified_at null) until the accountant confirms them in the console. A category's rate for the
-- payee's residency is read on the day; nothing in code holds a rate. Not seeded (Q11): the small
-- business turnover limit, remittance days, the VAT return day and the input claim years.
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.building_construction.resident', 'NG', 2.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.building_construction.resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.building_construction.non_resident', 'NG', 5.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.building_construction.non_resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.other_construction.resident', 'NG', 5.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.other_construction.resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.other_construction.non_resident', 'NG', 10.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.other_construction.non_resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.supply_goods.resident', 'NG', 2.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.supply_goods.resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.supply_goods.non_resident', 'NG', 5.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant. Non-resident rate needs confirmation: PwC Tax Summaries lists none for non-resident supply of goods.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.supply_goods.non_resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.professional_services.resident', 'NG', 5.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.professional_services.resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.professional_services.non_resident', 'NG', 10.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.professional_services.non_resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.rent.resident', 'NG', 10.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant. Needs confirmation: rent and hire of equipment, both rates.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.rent.resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.rent.non_resident', 'NG', 10.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant. Needs confirmation: rent and hire of equipment, both rates.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.rent.non_resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.interest.resident', 'NG', 10.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant. Needs confirmation: interest, both rates.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.interest.resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.interest.non_resident', 'NG', 10.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant. Needs confirmation: interest, both rates.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.interest.non_resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.brokerage.resident', 'NG', 5.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.brokerage.resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.brokerage.non_resident', 'NG', 10.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.brokerage.non_resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.directors_fees.resident', 'NG', 15.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant. Directors’ fees paid to an individual director.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.directors_fees.resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.directors_fees.non_resident', 'NG', 20.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant. Directors’ fees paid to an individual director.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.directors_fees.non_resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.other_services.resident', 'NG', 2.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant. Medium confidence: the catch-all for services not listed elsewhere (plan Q10); confirm with the accountant.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.other_services.resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.other_services.non_resident', 'NG', 5.0000, 'percent', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant. Medium confidence: the catch-all for services not listed elsewhere (plan Q10); confirm with the accountant.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.other_services.non_resident' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.no_tin_multiplier', 'NG', 2.0000, 'multiplier', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant. A payee without a TIN suffers twice the rate. The cap at 20% and the exclusion of passive income (interest, dividends, rent) need confirmation.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.no_tin_multiplier' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.small_business_monthly_limit', 'NG', 2000000.0000, 'naira', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, First Schedule (gazetted 2 Oct 2024, effective 1 Jan 2025); continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026: continuation to be confirmed by the accountant. A small business with a valid TIN suffers no WHT on supplies below this in a month. PwC phrases it per transaction; Aluko & Oyebode per month: needs confirmation.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.small_business_monthly_limit' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
-- Old-books lines post to the `accrued_expenses` role (code posts to roles, never to codes, 0059).
-- Mapped once to each existing chart's 2110 when it is still the template's accrual account,
-- live and on everywhere (ledger_roles_kept refuses anything else). A chart that already maps the
-- role is skipped; one that renamed or archived 2110 is left for the accountant to map on the
-- chart page (pre-deploy: list them with the query in the PR description). The template is now
-- version 3, so new charts get the mapping when copied.
INSERT INTO ledger_posting_roles (organization_id, role, account_id)
SELECT a.organization_id, 'accrued_expenses', a.id
FROM ledger_accounts a
WHERE a.code = '2110' AND a.subtype::text = 'accrual' AND a.archived_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM ledger_account_companies c
    WHERE c.organization_id = a.organization_id AND c.account_id = a.id
      AND c.switched_off_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM ledger_posting_roles r
    WHERE r.organization_id = a.organization_id AND r.role::text = 'accrued_expenses')
ON CONFLICT (organization_id, role) DO NOTHING;
--> statement-breakpoint
-- 1690 Accumulated depreciation is a fixed asset account but a contra one: no bill line may post
-- to it. The `accumulated_depreciation` role marks it (data, not a code in the guard), mapped the
-- same way as accrued expenses above: the template's 1690, live and on everywhere, once.
INSERT INTO ledger_posting_roles (organization_id, role, account_id)
SELECT a.organization_id, 'accumulated_depreciation', a.id
FROM ledger_accounts a
WHERE a.code = '1690' AND a.subtype::text = 'fixed_asset' AND a.archived_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM ledger_account_companies c
    WHERE c.organization_id = a.organization_id AND c.account_id = a.id
      AND c.switched_off_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM ledger_posting_roles r
    WHERE r.organization_id = a.organization_id AND r.role::text = 'accumulated_depreciation')
ON CONFLICT (organization_id, role) DO NOTHING;
--> statement-breakpoint
-- Idempotent: the default rule *Approve a bill* (plan §6, Q13), for every organization with an
-- active owner and no rule for the action yet: any amount, one step, Finance or Owner, all
-- companies. New organizations get it at sign-up (seedDefaultRules reads the catalog). One
-- statement, as 0103's.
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'finance.bill.approve'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'finance.bill.approve', NULL, true, owner_member_id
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
    'Approve a bill',
    jsonb_build_object(
      'action', 'Approve a bill',
      'when', 'Any amount',
      'approvedBy', 'Finance or Owner',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'finance.bill.approve',
      'version', 1,
      'migration', '0108_vendor_bills_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key IN ('finance', 'owner')
  AND r.is_system;
