-- Finance slice 10 PR 1 (plan §3 `0115`; decisions 0085 and 0086): the guards for WHT
-- remittances, their items and credit notes; the refusal to reverse a remitted payment; the
-- rewritten source-event check; the statutory day-of-month check; and the two due-day rules. As
-- 0111 and 0113: each function sets its search_path, reads only rows of NEW's (or OLD's)
-- organization and raises check_violation naming its guard in CONSTRAINT (isGuardViolation tells
-- them apart); DETAIL says which rule. The services check first under the same locks, so these
-- only stop a raw write or a forgotten path. The three remittance tables are new and empty.

-- 1. The new source posts `paid` (and, with decision 0086, its mirror `reversed`). 0114 added and
--    committed `wht_remittance`. Re-added NOT VALID and then validated, as 0111 did: ACCESS
--    EXCLUSIVE on journal_entries until the migrator commits, the validating scan included.
--    Pre-deploy: `select count(*) from journal_entries`. Same text as the schema's.
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_event" CHECK (("journal_entries"."source_type"::text, "journal_entries"."event"::text) in (('receipt', 'recorded'), ('receipt', 'reversed'), ('receipt', 'reversed_covered'), ('refund', 'due'), ('refund_payment', 'paid'), ('grn', 'received'), ('grn', 'reversed'), ('grn', 'reversed_covered'), ('opening_position', 'imported'), ('opening_position', 'undone'), ('opening_position', 'undone_covered'), ('opening_balance', 'posted'), ('manual_journal', 'posted'), ('manual_journal', 'reversed'), ('fx_revaluation', 'posted'), ('opening_revaluation', 'posted'), ('vendor_bill', 'recorded'), ('vendor_bill', 'voided'), ('bill_payment', 'paid'), ('bill_payment', 'reversed'), ('wht_remittance', 'paid'), ('wht_remittance', 'reversed'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint

-- 2. A remittance is dated where a record may be (0103's ledger_source_open: not in a locked
--    month, not on or before the start), only for a company whose books have started. The
--    period's own month may be locked: only the remittance's day must be open (plan §2 rule 3).
CREATE FUNCTION wht_remittances_open() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_started timestamptz;
BEGIN
  SELECT s.started_at INTO v_started FROM books_settings s
    WHERE s.organization_id = NEW.organization_id AND s.entity_id = NEW.entity_id
    FOR SHARE;
  IF v_started IS NULL THEN
    RAISE EXCEPTION 'a WHT remittance waits for its company''s books to start'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_open',
        DETAIL = 'books_not_started';
  END IF;
  PERFORM ledger_source_open(NEW.organization_id, NEW.entity_id, NEW.paid_on,
    'a WHT remittance');
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER wht_remittances_open
  BEFORE INSERT ON wht_remittances
  FOR EACH ROW EXECUTE FUNCTION wht_remittances_open();
--> statement-breakpoint

-- 3. Remittances and their items are never changed or removed: a wrong one is reversed by a row
--    of its own (decision 0086, PR 4). A credit note changes only in its PDFs (each set once) and
--    its email state; it is never removed.
CREATE FUNCTION wht_remittances_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: reverse the remittance instead', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_append_only',
      DETAIL = lower(TG_OP);
END;
$$;
--> statement-breakpoint
CREATE TRIGGER wht_remittances_append_only
  BEFORE UPDATE OR DELETE ON wht_remittances
  FOR EACH ROW EXECUTE FUNCTION wht_remittances_append_only();
--> statement-breakpoint
CREATE TRIGGER wht_remittances_no_truncate
  BEFORE TRUNCATE ON wht_remittances
  FOR EACH STATEMENT EXECUTE FUNCTION wht_remittances_append_only();
--> statement-breakpoint
CREATE TRIGGER wht_remittance_items_append_only
  BEFORE UPDATE OR DELETE ON wht_remittance_items
  FOR EACH ROW EXECUTE FUNCTION wht_remittances_append_only();
--> statement-breakpoint
CREATE TRIGGER wht_remittance_items_no_truncate
  BEFORE TRUNCATE ON wht_remittance_items
  FOR EACH STATEMENT EXECUTE FUNCTION wht_remittances_append_only();
--> statement-breakpoint
CREATE FUNCTION wht_credit_notes_frozen() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'a WHT credit note is never removed: reverse its remittance instead'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_credit_notes_frozen',
        DETAIL = lower(TG_OP);
  END IF;
  IF NEW.id <> OLD.id OR NEW.organization_id <> OLD.organization_id
    OR NEW.entity_id <> OLD.entity_id OR NEW.number <> OLD.number
    OR NEW.remittance_id <> OLD.remittance_id OR NEW.payment_id <> OLD.payment_id
    OR NEW.vendor_id <> OLD.vendor_id OR NEW.snapshot <> OLD.snapshot
    OR NEW.created_at <> OLD.created_at
  THEN
    RAISE EXCEPTION 'a WHT credit note''s number, payment and snapshot never change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_credit_notes_frozen',
        DETAIL = 'fixed';
  END IF;
  -- Each PDF is stored once: a later render never replaces it (0037).
  IF (OLD.pdf_file_id IS NOT NULL AND NEW.pdf_file_id IS DISTINCT FROM OLD.pdf_file_id)
    OR (OLD.cancelled_pdf_file_id IS NOT NULL
      AND NEW.cancelled_pdf_file_id IS DISTINCT FROM OLD.cancelled_pdf_file_id)
  THEN
    RAISE EXCEPTION 'a WHT credit note''s PDF is set once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_credit_notes_frozen',
        DETAIL = 'pdf';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER wht_credit_notes_frozen
  BEFORE UPDATE OR DELETE ON wht_credit_notes
  FOR EACH ROW EXECUTE FUNCTION wht_credit_notes_frozen();
--> statement-breakpoint
CREATE TRIGGER wht_credit_notes_no_truncate
  BEFORE TRUNCATE ON wht_credit_notes
  FOR EACH STATEMENT EXECUTE FUNCTION wht_remittances_append_only();
--> statement-breakpoint

-- 4a. The commit check (5 below) skips a remittance's rows at or below the newest id it has
--     checked (its watermark). So a row at or below it is refused as it is written: uuidv7 ids
--     only grow within a session, and only a hand-picked id lands under the mark.
CREATE FUNCTION wht_remittances_above_watermark(p_remittance uuid, p_id uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_seen text;
BEGIN
  v_seen := current_setting('vento_wht.balanced_' || replace(p_remittance::text, '-', ''), true);
  IF v_seen IS NOT NULL AND v_seen <> '' AND p_id <= v_seen::uuid THEN
    RAISE EXCEPTION 'a remittance''s row is written with a new id'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_balanced',
        DETAIL = 'watermark';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION wht_credit_notes_above_watermark() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM wht_remittances_above_watermark(NEW.remittance_id, NEW.id);
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER wht_credit_notes_above_watermark
  BEFORE INSERT ON wht_credit_notes
  FOR EACH ROW EXECUTE FUNCTION wht_credit_notes_above_watermark();
--> statement-breakpoint

-- 4. What an item may cover: a live payment of the remittance's company (the composite key ties
--    it), paid in the remittance's month and on or before its day, its whole WHT, every WHT line
--    of it with an amount owed to the remittance's authority (and state), and the payment's own
--    vendor. The payment is taken FOR NO KEY UPDATE (it is append-only, so nothing updates it):
--    two remittances covering one payment, or a remittance and the payment's reversal (7 below),
--    queue on it, and the second sees the first once it commits.
CREATE FUNCTION wht_remittance_items_coverable() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r record;
  p record;
BEGIN
  PERFORM wht_remittances_above_watermark(NEW.remittance_id, NEW.id);
  SELECT x.authority::text AS authority, x.authority_state, x.period_month, x.paid_on INTO r
    FROM wht_remittances x
    WHERE x.organization_id = NEW.organization_id AND x.id = NEW.remittance_id;
  SELECT y.vendor_id, y.paid_on, y.wht_amount INTO p FROM bill_payments y
    WHERE y.organization_id = NEW.organization_id AND y.id = NEW.payment_id
    FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM bill_payment_reversals v
      WHERE v.organization_id = NEW.organization_id AND v.payment_id = NEW.payment_id) THEN
    RAISE EXCEPTION 'a reversed payment''s WHT is never remitted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittance_items_coverable',
        DETAIL = 'payment_reversed';
  END IF;
  IF p.paid_on < r.period_month OR p.paid_on >= (r.period_month + interval '1 month')::date
      OR p.paid_on > r.paid_on THEN
    RAISE EXCEPTION 'a remittance covers payments of its month paid on or before its day'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittance_items_coverable',
        DETAIL = 'period';
  END IF;
  IF p.wht_amount <> NEW.amount THEN
    RAISE EXCEPTION 'a remittance covers a payment''s whole WHT, %', p.wht_amount
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittance_items_coverable',
        DETAIL = 'amount';
  END IF;
  IF EXISTS (SELECT 1 FROM bill_payment_wht w
      WHERE w.organization_id = NEW.organization_id AND w.payment_id = NEW.payment_id
        AND w.amount > 0
        AND (w.authority::text IS DISTINCT FROM r.authority
          OR w.authority_state IS DISTINCT FROM r.authority_state)) THEN
    RAISE EXCEPTION 'a remittance covers WHT owed to its own authority only'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittance_items_coverable',
        DETAIL = 'authority';
  END IF;
  IF p.vendor_id <> NEW.vendor_id THEN
    RAISE EXCEPTION 'a remittance item names its payment''s vendor'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittance_items_coverable',
        DETAIL = 'vendor';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER wht_remittance_items_coverable
  BEFORE INSERT ON wht_remittance_items
  FOR EACH ROW EXECUTE FUNCTION wht_remittance_items_coverable();
--> statement-breakpoint

-- 5. At commit, per remittance: its amount and count are its items' sum and count; no payment it
--    covers is on another remittance (PR 4's 0117 adds "without a reversal row"); and it has one
--    credit note per item, for that item's vendor.
CREATE FUNCTION wht_remittances_balanced_check(p_org uuid, p_remittance uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r record;
  v_sum numeric;
  v_count int;
  v_notes int;
BEGIN
  SELECT x.amount, x.payment_count INTO r FROM wht_remittances x
    WHERE x.organization_id = p_org AND x.id = p_remittance;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT coalesce(sum(i.amount), 0), count(*) INTO v_sum, v_count FROM wht_remittance_items i
    WHERE i.organization_id = p_org AND i.remittance_id = p_remittance;
  IF v_sum <> r.amount OR v_count <> r.payment_count THEN
    RAISE EXCEPTION 'a remittance of % for % payments covers % in %', r.amount,
      r.payment_count, v_sum, v_count
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_balanced',
        DETAIL = 'items';
  END IF;
  IF EXISTS (SELECT 1 FROM wht_remittance_items i
      JOIN wht_remittance_items o ON o.organization_id = i.organization_id
        AND o.payment_id = i.payment_id AND o.remittance_id <> i.remittance_id
      WHERE i.organization_id = p_org AND i.remittance_id = p_remittance) THEN
    RAISE EXCEPTION 'a payment''s WHT is on one live remittance only'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_balanced',
        DETAIL = 'covered_twice';
  END IF;
  -- As many notes as items (a note's item pair is unique), each naming its item's vendor. The
  -- item is read per note through the (remittance, payment) key: at commit the planner's
  -- statistics don't know this transaction's rows yet, and a join here goes quadratic.
  SELECT count(*) INTO v_notes FROM wht_credit_notes n
    WHERE n.organization_id = p_org AND n.remittance_id = p_remittance;
  IF v_notes <> v_count OR EXISTS (SELECT 1 FROM wht_credit_notes n
      WHERE n.organization_id = p_org AND n.remittance_id = p_remittance
        AND n.vendor_id IS DISTINCT FROM (SELECT i.vendor_id FROM wht_remittance_items i
          WHERE i.organization_id = p_org AND i.remittance_id = p_remittance
            AND i.payment_id = n.payment_id)) THEN
    RAISE EXCEPTION 'a remittance issues one credit note per payment it covers'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_balanced',
        DETAIL = 'credit_notes';
  END IF;
END;
$$;
--> statement-breakpoint
-- One check per remittance, not one per item or note: a 5,000-payment remittance would otherwise
-- check itself 10,000 times at commit. A check notes, for this transaction only, the newest item
-- and note id it saw (uuidv7, rising within a session); a later row's trigger at or below that
-- has nothing new to check. A row added after a check (SET CONSTRAINTS … IMMEDIATE mid-way) has
-- a later id and is checked again; another transaction has no note and always checks.
CREATE FUNCTION wht_remittances_balanced() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_remittance uuid;
  v_key text;
  v_seen text;
  v_newest uuid;
BEGIN
  IF TG_TABLE_NAME = 'wht_remittances' THEN
    v_remittance := NEW.id;
  ELSE
    v_remittance := NEW.remittance_id;
  END IF;
  v_key := 'vento_wht.balanced_' || replace(v_remittance::text, '-', '');
  v_seen := current_setting(v_key, true);
  IF v_seen IS NOT NULL AND v_seen <> '' AND NEW.id <= v_seen::uuid THEN
    RETURN NULL;
  END IF;
  PERFORM wht_remittances_balanced_check(NEW.organization_id, v_remittance);
  -- uuid has no max(); its canonical text sorts the same way byte by byte.
  SELECT greatest(
      (SELECT max(i.id::text COLLATE "C") FROM wht_remittance_items i
        WHERE i.organization_id = NEW.organization_id AND i.remittance_id = v_remittance)::uuid,
      (SELECT max(n.id::text COLLATE "C") FROM wht_credit_notes n
        WHERE n.organization_id = NEW.organization_id AND n.remittance_id = v_remittance)::uuid,
      v_remittance)
    INTO v_newest;
  PERFORM set_config(v_key, v_newest::text, true);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER wht_remittances_balanced
  AFTER INSERT ON wht_remittances
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION wht_remittances_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER wht_remittance_items_balanced
  AFTER INSERT ON wht_remittance_items
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION wht_remittances_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER wht_credit_notes_balanced
  AFTER INSERT ON wht_credit_notes
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION wht_remittances_balanced();
--> statement-breakpoint

-- 6. At commit, a remittance has its entry (plan §5 "The ledger source"): the `wht_remittance` /
--    `paid` link names a posted entry of the remittance's company, dated its paid-on day, that
--    credits the bank account's own ledger account the amount and debits the authority's WHT role
--    (2310 the NRS, 2315 the states) exactly each vendor's items, and nothing on the other role. An
--    entry for a remittance that isn't there is refused the same way.
CREATE FUNCTION wht_remittances_posted_check(p_org uuid, p_remittance uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r record;
  e record;
  v_role text;
  v_other text;
BEGIN
  SELECT x.entity_id, x.paid_on, x.collection_account_id, x.amount, x.authority::text AS authority
    INTO r FROM wht_remittances x WHERE x.organization_id = p_org AND x.id = p_remittance;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a WHT remittance entry names a remittance'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_posted',
        DETAIL = 'no_remittance';
  END IF;
  SELECT j.id, j.entity_id, j.entry_date INTO e
    FROM posting_links l
    JOIN journal_entries j ON j.organization_id = l.organization_id AND j.id = l.entry_id
    WHERE l.organization_id = p_org AND l.source_type::text = 'wht_remittance'
      AND l.source_id = p_remittance AND l.event::text = 'paid' AND l.outcome::text = 'posted';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a remittance commits only with its posted entry'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_posted',
        DETAIL = 'no_entry';
  END IF;
  IF e.entity_id <> r.entity_id OR e.entry_date <> r.paid_on THEN
    RAISE EXCEPTION 'a remittance''s entry is in its company, dated its paid-on day'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_posted',
        DETAIL = 'entry_header';
  END IF;
  IF r.amount <> (SELECT coalesce(sum(jl.credit - jl.debit), 0) FROM journal_lines jl
      JOIN ledger_accounts a ON a.organization_id = jl.organization_id AND a.id = jl.account_id
      WHERE jl.organization_id = p_org AND jl.entry_id = e.id
        AND a.collection_account_id = r.collection_account_id) THEN
    RAISE EXCEPTION 'a remittance''s entry credits its bank account the amount'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_posted',
        DETAIL = 'bank';
  END IF;
  v_role := CASE WHEN r.authority = 'state' THEN 'wht_payable_state' ELSE 'wht_payable_federal' END;
  v_other := CASE WHEN r.authority = 'state' THEN 'wht_payable_federal' ELSE 'wht_payable_state' END;
  -- Per vendor, both ways: every vendor's items are debited exactly, and no line names anyone else.
  IF EXISTS (
    SELECT 1 FROM (
      SELECT i.vendor_id AS contact_id, sum(i.amount) AS items, 0::numeric AS lines
        FROM wht_remittance_items i
        WHERE i.organization_id = p_org AND i.remittance_id = p_remittance
        GROUP BY i.vendor_id
      UNION ALL
      SELECT jl.contact_id, 0::numeric, sum(jl.debit - jl.credit)
        FROM journal_lines jl
        JOIN ledger_posting_roles pr ON pr.organization_id = jl.organization_id
          AND pr.account_id = jl.account_id AND pr.role::text = v_role
        WHERE jl.organization_id = p_org AND jl.entry_id = e.id
        GROUP BY jl.contact_id
    ) t
    GROUP BY t.contact_id
    HAVING sum(t.items) <> sum(t.lines) OR t.contact_id IS NULL) THEN
    RAISE EXCEPTION 'a remittance''s entry debits its authority''s WHT payable each vendor''s items'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_posted',
        DETAIL = 'wht';
  END IF;
  IF EXISTS (SELECT 1 FROM journal_lines jl
      JOIN ledger_posting_roles pr ON pr.organization_id = jl.organization_id
        AND pr.account_id = jl.account_id AND pr.role::text = v_other
      WHERE jl.organization_id = p_org AND jl.entry_id = e.id) THEN
    RAISE EXCEPTION 'a remittance''s entry never touches the other authority''s WHT payable'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_posted',
        DETAIL = 'other_authority';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION wht_remittances_posted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'wht_remittances' THEN
    PERFORM wht_remittances_posted_check(NEW.organization_id, NEW.id);
  ELSIF NEW.event::text = 'paid' THEN
    PERFORM wht_remittances_posted_check(NEW.organization_id, NEW.source_id);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER wht_remittances_posted
  AFTER INSERT ON wht_remittances
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION wht_remittances_posted();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_wht_remittance
  AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.source_type::text = 'wht_remittance')
  EXECUTE FUNCTION wht_remittances_posted();
--> statement-breakpoint

-- 7. Decision 0085: a payment whose WHT is on a live remittance is never reversed (PR 4's 0117
--    adds "without a reversal row" for the remittance). The payment is taken FOR NO KEY UPDATE, as
--    the item's guard does, so a reversal and a remittance of the same payment queue on it. 0113's
--    functions are not touched.
CREATE FUNCTION bill_payment_reversals_unremitted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM bill_payments p
    WHERE p.organization_id = NEW.organization_id AND p.id = NEW.payment_id
    FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM wht_remittance_items i
      WHERE i.organization_id = NEW.organization_id AND i.payment_id = NEW.payment_id) THEN
    RAISE EXCEPTION 'a payment whose WHT is remitted is never reversed: reverse the remittance first'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payment_reversals_unremitted',
        DETAIL = 'wht_remitted';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bill_payment_reversals_unremitted
  BEFORE INSERT ON bill_payment_reversals
  FOR EACH ROW EXECUTE FUNCTION bill_payment_reversals_unremitted();
--> statement-breakpoint

-- 8. A day of the month is a whole day, 1 to 31. NOT VALID then validated: statutory_rules is a
--    few dozen rows.
ALTER TABLE "statutory_rules" ADD CONSTRAINT "statutory_rules_day_of_month" CHECK ("statutory_rules"."unit"::text <> 'day_of_month' or ("statutory_rules"."value" between 1 and 31 and "statutory_rules"."value" = trunc("statutory_rules"."value"))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "statutory_rules" VALIDATE CONSTRAINT "statutory_rules_day_of_month";
--> statement-breakpoint

-- 9. The due days (plan §3, spec Q15), Vento-wide, idempotent as 0108, unverified (verified_at
--    null) until the owner's accountant confirms them. A due date is day N of the month after the
--    payment's month, read from the rule in force on that month's first day; a day past a short
--    month's end is its last day. Nothing posts from these: a wrong day only moves a due date.
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.remittance_day_federal', 'NG', 21.0000, 'day_of_month', DATE '2025-01-01',
  'Deduction of Tax at Source (Withholding) Regulations 2024, effective 1 Jan 2025: WHT deducted is remitted to the NRS (then FIRS) by the 21st of the month after the deduction; continued under the Nigeria Tax Administration Act 2025 from 1 Jan 2026 (FG timelines as reported Dec 2025). Needs confirmation against the 2026 Regulations.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.remittance_day_federal' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
--> statement-breakpoint
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'wht.remittance_day_state', 'NG', 30.0000, 'day_of_month', DATE '2025-01-01',
  'One NG-wide day for WHT owed to a state IRS (spec Q15, decision 0062): the FG''s published timelines (as reported Dec 2025) give the 30th for remittances to state IRSs; other guides give the 21st, and states may set their own. Needs confirmation by the accountant, per state.'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'wht.remittance_day_state' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2025-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
