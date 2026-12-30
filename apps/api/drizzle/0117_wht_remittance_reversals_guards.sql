-- Finance slice 10 PR 4 (plan §3 `0117`, decision 0086): a WHT remittance is corrected only by an
-- approved reversal. "Live" now means "with no reversal row" in 0115's coverage guards (the
-- functions are replaced in place; their triggers keep calling them), each reversal commits only
-- with its mirror entry, and a cancelled credit note's PDF is only for a reversed remittance. As
-- 0113 and 0115: each function sets its search_path, reads only rows of NEW's organization and
-- raises check_violation naming its guard in CONSTRAINT. The service checks first under the same
-- locks; these stop a raw write or a forgotten path. `wht_remittance_reversals` is new and empty.

-- 1. Reversals are never changed or removed, and are dated where a record may be: not in a locked
--    month, not on or before the books' start (0103), and never before the remittance's day.
CREATE FUNCTION wht_remittance_reversals_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'wht_remittance_reversals is append-only: record the remittance again instead'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittance_reversals_append_only',
      DETAIL = lower(TG_OP);
END;
$$;
--> statement-breakpoint
CREATE TRIGGER wht_remittance_reversals_append_only
  BEFORE UPDATE OR DELETE ON wht_remittance_reversals
  FOR EACH ROW EXECUTE FUNCTION wht_remittance_reversals_append_only();
--> statement-breakpoint
CREATE TRIGGER wht_remittance_reversals_no_truncate
  BEFORE TRUNCATE ON wht_remittance_reversals
  FOR EACH STATEMENT EXECUTE FUNCTION wht_remittance_reversals_append_only();
--> statement-breakpoint
-- The remittance is read FOR NO KEY UPDATE (it is append-only, so nothing updates it), so a
-- second reversal of it waits here and is then refused by the unique key. Nothing else needs it:
-- items are written only in the remittance's own recording transaction, before any reversal
-- can see it, and a cancelled PDF only once the reversal row exists (6).
CREATE FUNCTION wht_remittance_reversals_open() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_paid_on date;
BEGIN
  PERFORM ledger_source_open(NEW.organization_id, NEW.entity_id, NEW.reversed_on,
    'a remittance reversal');
  SELECT r.paid_on INTO v_paid_on FROM wht_remittances r
    WHERE r.organization_id = NEW.organization_id AND r.id = NEW.remittance_id
    FOR NO KEY UPDATE;
  IF NEW.reversed_on < v_paid_on THEN
    RAISE EXCEPTION 'a remittance reversal is dated on or after its remittance, %', v_paid_on
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittance_reversals_open',
        DETAIL = 'before_remittance';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER wht_remittance_reversals_open
  BEFORE INSERT ON wht_remittance_reversals
  FOR EACH ROW EXECUTE FUNCTION wht_remittance_reversals_open();
--> statement-breakpoint

-- 2. At commit, a reversal has its entry: the `wht_remittance` / `reversed` link names a posted
--    entry of the remittance's company, dated the reversal's day, that reverses the remittance's
--    `paid` entry (0090's journal_entries_reversal checks it mirrors it line for line). A
--    `reversed` entry for a remittance with no reversal row is refused the same way.
CREATE FUNCTION wht_remittance_reversals_posted_check(p_org uuid, p_remittance uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r record;
  e record;
  v_paid uuid;
BEGIN
  SELECT x.entity_id, x.reversed_on INTO r FROM wht_remittance_reversals x
    WHERE x.organization_id = p_org AND x.remittance_id = p_remittance;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a remittance''s reversal entry names its reversal'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittance_reversals_posted',
        DETAIL = 'no_reversal';
  END IF;
  SELECT l.entry_id INTO v_paid FROM posting_links l
    WHERE l.organization_id = p_org AND l.source_type::text = 'wht_remittance'
      AND l.source_id = p_remittance AND l.event::text = 'paid' AND l.outcome::text = 'posted';
  SELECT j.id, j.entity_id, j.entry_date, j.reverses_entry_id INTO e
    FROM posting_links l
    JOIN journal_entries j ON j.organization_id = l.organization_id AND j.id = l.entry_id
    WHERE l.organization_id = p_org AND l.source_type::text = 'wht_remittance'
      AND l.source_id = p_remittance AND l.event::text = 'reversed'
      AND l.outcome::text = 'posted';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a remittance reversal commits only with its posted entry'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittance_reversals_posted',
        DETAIL = 'no_entry';
  END IF;
  IF e.entity_id <> r.entity_id OR e.entry_date <> r.reversed_on
      OR v_paid IS NULL OR e.reverses_entry_id IS DISTINCT FROM v_paid THEN
    RAISE EXCEPTION 'a remittance reversal''s entry is in its company, dated its day, reversing the remittance''s'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittance_reversals_posted',
        DETAIL = 'entry_header';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION wht_remittance_reversals_posted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'wht_remittance_reversals' THEN
    PERFORM wht_remittance_reversals_posted_check(NEW.organization_id, NEW.remittance_id);
  ELSIF NEW.event::text = 'reversed' THEN
    PERFORM wht_remittance_reversals_posted_check(NEW.organization_id, NEW.source_id);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER wht_remittance_reversals_posted
  AFTER INSERT ON wht_remittance_reversals
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION wht_remittance_reversals_posted();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_wht_remittance_reversed
  AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.source_type::text = 'wht_remittance' AND NEW.event::text = 'reversed')
  EXECUTE FUNCTION wht_remittance_reversals_posted();
--> statement-breakpoint

-- 3. 0115's item guard (4), plus: an item is never added to a reversed remittance. The rest is
--    0115's text unchanged.
CREATE OR REPLACE FUNCTION wht_remittance_items_coverable() RETURNS trigger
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
  IF EXISTS (SELECT 1 FROM wht_remittance_reversals v
      WHERE v.organization_id = NEW.organization_id AND v.remittance_id = NEW.remittance_id) THEN
    RAISE EXCEPTION 'a reversed remittance covers nothing new'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittance_items_coverable',
        DETAIL = 'remittance_reversed';
  END IF;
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

-- 4. 0115's commit check (5), with "covered twice" meaning "on another remittance that has no
--    reversal row": once a remittance is reversed its payments are to remit again, and a new
--    remittance may cover them. The rest is 0115's text unchanged.
CREATE OR REPLACE FUNCTION wht_remittances_balanced_check(p_org uuid, p_remittance uuid)
RETURNS void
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
      WHERE i.organization_id = p_org AND i.remittance_id = p_remittance
        AND NOT EXISTS (SELECT 1 FROM wht_remittance_reversals v
          WHERE v.organization_id = o.organization_id AND v.remittance_id = o.remittance_id)) THEN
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

-- 5. 0115's (7), decision 0085 with 0086: a payment whose WHT is on a remittance that has no
--    reversal row is never reversed. Once that remittance is reversed, the payment may be.
CREATE OR REPLACE FUNCTION bill_payment_reversals_unremitted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM bill_payments p
    WHERE p.organization_id = NEW.organization_id AND p.id = NEW.payment_id
    FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM wht_remittance_items i
      WHERE i.organization_id = NEW.organization_id AND i.payment_id = NEW.payment_id
        AND NOT EXISTS (SELECT 1 FROM wht_remittance_reversals v
          WHERE v.organization_id = i.organization_id AND v.remittance_id = i.remittance_id)) THEN
    RAISE EXCEPTION 'a payment whose WHT is remitted is never reversed: reverse the remittance first'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payment_reversals_unremitted',
        DETAIL = 'wht_remitted';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 6. A credit note's cancelled PDF is set only once its remittance is reversed: the reversal row
--    is written first in the same transaction, or committed before the render.
CREATE FUNCTION wht_credit_notes_cancelled_pdf() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.cancelled_pdf_file_id IS NOT NULL AND OLD.cancelled_pdf_file_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM wht_remittance_reversals v
        WHERE v.organization_id = NEW.organization_id AND v.remittance_id = NEW.remittance_id)
  THEN
    RAISE EXCEPTION 'a credit note reads cancelled only once its remittance is reversed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_credit_notes_cancelled_pdf',
        DETAIL = 'not_reversed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER wht_credit_notes_cancelled_pdf
  BEFORE UPDATE ON wht_credit_notes
  FOR EACH ROW EXECUTE FUNCTION wht_credit_notes_cancelled_pdf();
--> statement-breakpoint

-- 7. Idempotent: the default rule *Reverse a WHT remittance* (decision 0086), for every
--    organization with an active owner and no rule for the action yet: any amount, one step,
--    Finance or Owner, all companies, as 0113's. New organizations get it at sign-up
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'finance.wht_remittance.reverse'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'finance.wht_remittance.reverse', NULL, true, owner_member_id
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
    'Reverse a WHT remittance',
    jsonb_build_object(
      'action', 'Reverse a WHT remittance',
      'when', 'Any amount',
      'approvedBy', 'Finance or Owner',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'finance.wht_remittance.reverse',
      'version', 1,
      'migration', '0117_wht_remittance_reversals_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key IN ('finance', 'owner')
  AND r.is_system;
--> statement-breakpoint

-- 8. A company belongs to one organization, so `entity_id` fixes `organization_id`. Without this
-- the planner multiplies the two filters as if they were independent. Taxes' per-line detail
-- (`leftPeriods`) then expects about one payment per open month, not hundreds, and picks a probe
-- per payment over a hash join (30–40 ms against about 20 ms over twelve open months, plan §12).
-- No rows are changed or row-locked. ANALYZE reads a sample and holds SHARE UPDATE EXCLUSIVE on
-- bill_payments until the migration commits, which blocks autovacuum and DDL on the table (not
-- reads or writes). Pre-deploy: `select count(*) from bill_payments`; on R1's sizes it is quick.
CREATE STATISTICS IF NOT EXISTS bill_payments_org_entity_stats (dependencies, ndistinct)
  ON organization_id, entity_id FROM bill_payments;
--> statement-breakpoint
ANALYZE bill_payments;
