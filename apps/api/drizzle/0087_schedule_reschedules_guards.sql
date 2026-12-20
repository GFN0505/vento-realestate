-- Sales slice 8 PR 2 (plan §3, decisions 0053 and 0054): the guards for rescheduling a payment
-- plan. The app connects as the table owner, so triggers, not grants, keep these. Each raises
-- check_violation naming itself in CONSTRAINT (isGuardViolation tells guards apart), pins its
-- search_path, compares enums as text (as 0062's do), and reads only rows of NEW's organization.
--
-- "In this transaction" is `created_at = now()` (or `voided_at = now()`) throughout (review m-2).
-- now() is the transaction's start, fixed for its whole life, and those columns default to it (or
-- the writer sets `now()`), so a row this transaction wrote always matches. It fails closed: a row
-- from any earlier transaction carries an earlier time and never matches, so the guard refuses.
-- The only false match is a row stamped with this transaction's exact start microsecond by some
-- other writer; even then it buys nothing alone, as the flow, rows and fit guards still check the
-- record, the rows and the money independently. A plain timestamp needs no extra column or
-- session state, and every writer of these rows (applyRescheduleRows) runs in one transaction.

-- receipt_allocations_fit (0062), with the receipt check counting each naira once: a reschedule
-- that splits a part-paid row inserts a second allocation for the same money on the part row
-- (decision 0054). A moved allocation always has its source's receipt and amount
-- (receipt_allocations_moved) and each allocation moves at most once (unique), so every chain of
-- moves has one original and one allocation not moved away, for the same amount: summing the
-- originals equals summing those not moved away (`notMovedSql`), with no second read of the
-- table. (The `not exists` form made a 2,000-sale register import's deferred checks 6x slower:
-- the trigger's cached plan, on statistics stale within the import's own transaction.) The row
-- checks are unchanged: the void row and the part row each count their own allocations.
CREATE OR REPLACE FUNCTION receipt_allocations_fit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF (SELECT coalesce(sum(a.amount), 0) FROM receipt_allocations a
      WHERE a.organization_id = NEW.organization_id AND a.receipt_id = NEW.receipt_id
        AND a.moved_from_allocation_id IS NULL)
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

-- A moved allocation (decision 0054) names an allocation of the same receipt, sale, currency and
-- amount; that receipt isn't reversed; the source's row was voided `rescheduled`; and it lands on
-- that row's part row, written in this same transaction. Each allocation moves at most once
-- (receipt_allocations_moved_from_unique). Updates and deletes are already refused
-- (payments_append_only, payments_history_kept).
CREATE FUNCTION receipt_allocations_moved() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  src receipt_allocations%ROWTYPE;
BEGIN
  SELECT * INTO src FROM receipt_allocations a
    WHERE a.organization_id = NEW.organization_id AND a.id = NEW.moved_from_allocation_id;
  IF src.id IS NULL
    OR src.receipt_id <> NEW.receipt_id
    OR src.subscription_id <> NEW.subscription_id
    OR src.currency <> NEW.currency
    OR src.amount <> NEW.amount
    OR NOT EXISTS (SELECT 1 FROM receipts rc
      WHERE rc.organization_id = NEW.organization_id AND rc.id = NEW.receipt_id
        AND rc.status::text <> 'reversed')
    OR NOT EXISTS (SELECT 1 FROM schedule_rows s
      WHERE s.organization_id = NEW.organization_id AND s.id = src.schedule_row_id
        AND s.voided_at IS NOT NULL AND s.void_reason::text = 'rescheduled')
    OR NOT EXISTS (SELECT 1 FROM schedule_rows p
      WHERE p.organization_id = NEW.organization_id AND p.id = NEW.schedule_row_id
        AND p.split_from_row_id = src.schedule_row_id AND p.created_at = now())
  THEN
    RAISE EXCEPTION 'an allocation moves once, unchanged, from a rescheduled row to its part row'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipt_allocations_moved';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER receipt_allocations_moved
  BEFORE INSERT ON receipt_allocations
  FOR EACH ROW
  WHEN (NEW.moved_from_allocation_id IS NOT NULL)
  EXECUTE FUNCTION receipt_allocations_moved();
--> statement-breakpoint

-- schedule_rows_balance (0074), with the charge rule of decision 0054: a part-paid charge splits
-- like an instalment, so a charge's live rows (of the newest version) add up to its amount,
-- however many there are. The total rule and the foreign-charge rule are unchanged.
CREATE OR REPLACE FUNCTION schedule_rows_balance() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sub_id uuid;
  org_id uuid;
  expected numeric;
  open_sale boolean;
  newest smallint;
  live_count integer;
  live_sum numeric;
BEGIN
  IF TG_TABLE_NAME = 'subscriptions' THEN
    sub_id := NEW.id;
  ELSE
    sub_id := NEW.subscription_id;
  END IF;
  org_id := NEW.organization_id;
  SELECT s.contract_price + coalesce((SELECT sum(c.amount) FROM subscription_charges c
      WHERE c.organization_id = s.organization_id AND c.subscription_id = s.id), 0),
    s.status::text IN ('offered', 'active', 'completed')
    INTO expected, open_sale
    FROM subscriptions s WHERE s.organization_id = org_id AND s.id = sub_id;
  SELECT max(r.version) INTO newest FROM schedule_rows r WHERE r.subscription_id = sub_id;
  SELECT count(*), coalesce(sum(r.amount), 0) INTO live_count, live_sum FROM schedule_rows r
    WHERE r.subscription_id = sub_id AND r.version = newest AND r.voided_at IS NULL;
  IF (live_count = 0 AND open_sale) OR (live_count > 0 AND live_sum <> expected) THEN
    RAISE EXCEPTION 'a schedule must add up to the contract price plus charges'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_balance';
  END IF;
  -- Each charge's live rows of the newest version add up to its amount. Outside a reschedule
  -- that is 0074's rule, one row for exactly the amount: a charge has more than one live row
  -- only when the extra ones were written by a reschedule (a part row, or the rest re-dated),
  -- so at most one of its live rows has no reschedule_id.
  IF live_count > 0 AND EXISTS (
    SELECT 1 FROM subscription_charges c
    WHERE c.organization_id = org_id AND c.subscription_id = sub_id
      AND (SELECT count(*) >= 1 AND sum(r.amount) = c.amount
          AND count(*) FILTER (WHERE r.reschedule_id IS NULL) <= 1
        FROM schedule_rows r
        WHERE r.subscription_id = sub_id
          AND r.subscription_charge_id = c.id AND r.version = newest
          AND r.voided_at IS NULL) IS NOT TRUE)
  THEN
    RAISE EXCEPTION 'a charge''s live rows must add up to its amount'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_balance';
  END IF;
  -- A foreign charge is its naira amount at the sale's rate, to the kobo (pence), half up.
  IF EXISTS (
    SELECT 1 FROM subscription_charges c
    JOIN subscriptions s ON s.organization_id = c.organization_id AND s.id = c.subscription_id
    WHERE c.organization_id = org_id AND c.subscription_id = sub_id
      AND c.amount <> CASE WHEN s.fx_rate IS NULL THEN c.amount_ngn
        ELSE round(c.amount_ngn / s.fx_rate, 2) END)
  THEN
    RAISE EXCEPTION 'a charge must be its naira amount at the sale''s rate'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_balance';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint

-- schedule_rows_fixed (0057), with the reschedule's columns frozen too, and a row voided
-- `rescheduled` only in the transaction that writes its active sale's reschedule (`now()` is the
-- transaction's start, so `created_at = now()` means "written in this transaction").
CREATE OR REPLACE FUNCTION schedule_rows_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sub_status text;
  with_deposit boolean;
  no_instalments boolean;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.position IS DISTINCT FROM OLD.position
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.instalment_number IS DISTINCT FROM OLD.instalment_number
    OR NEW.subscription_charge_id IS DISTINCT FROM OLD.subscription_charge_id
    OR NEW.label IS DISTINCT FROM OLD.label
    OR NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.reschedule_id IS DISTINCT FROM OLD.reschedule_id
    OR NEW.split_from_row_id IS DISTINCT FROM OLD.split_from_row_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.voided_at IS NOT NULL AND (NEW.voided_at IS DISTINCT FROM OLD.voided_at
      OR NEW.void_reason IS DISTINCT FROM OLD.void_reason))
  THEN
    RAISE EXCEPTION 'a schedule row never changes but for its deposit date and its void stamp'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_fixed';
  END IF;
  IF OLD.voided_at IS NULL AND NEW.void_reason::text = 'rescheduled' AND NOT EXISTS (
    SELECT 1 FROM schedule_reschedules r
    JOIN subscriptions s ON s.organization_id = r.organization_id AND s.id = r.subscription_id
    WHERE r.organization_id = NEW.organization_id AND r.subscription_id = NEW.subscription_id
      AND r.created_at = now() AND s.status::text = 'active')
  THEN
    RAISE EXCEPTION 'a row is voided as rescheduled only with its active sale''s reschedule'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_fixed';
  END IF;
  IF NEW.due_on IS DISTINCT FROM OLD.due_on THEN
    SELECT s.status::text INTO sub_status FROM subscriptions s
      WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id;
    SELECT c.due::text = 'with_deposit' INTO with_deposit FROM subscription_charges c
      WHERE c.organization_id = NEW.organization_id AND c.id = NEW.subscription_charge_id;
    -- An outright plan has no instalments: its last-instalment charges fall with the deposit and
    -- move with it too (money review).
    SELECT NOT EXISTS (SELECT 1 FROM schedule_rows i
      WHERE i.organization_id = NEW.organization_id AND i.subscription_id = NEW.subscription_id
        AND i.version = OLD.version AND i.kind::text = 'instalment')
      INTO no_instalments;
    IF NOT (OLD.version = 1 AND OLD.voided_at IS NULL AND sub_status = 'offered'
      AND (OLD.kind::text = 'deposit' OR (OLD.kind::text = 'charge' AND with_deposit)
        OR no_instalments))
    THEN
      RAISE EXCEPTION 'only the deposit (and charges due with it) move, while the offer stands'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_fixed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- A row naming a reschedule is written only in that reschedule's transaction, on an active sale,
-- at the sale's newest version. A part row (split_from_row_id) keeps its source's kind, number,
-- charge, label and due date, for less than the source, and its source was voided `rescheduled`
-- in this same transaction.
CREATE FUNCTION schedule_rows_rescheduled() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  newest smallint;
  src schedule_rows%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM schedule_reschedules r
    JOIN subscriptions s ON s.organization_id = r.organization_id AND s.id = r.subscription_id
    WHERE r.organization_id = NEW.organization_id AND r.id = NEW.reschedule_id
      AND r.subscription_id = NEW.subscription_id AND r.created_at = now()
      AND s.status::text = 'active')
  THEN
    RAISE EXCEPTION 'a rescheduled row is written with its active sale''s reschedule'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_rescheduled';
  END IF;
  SELECT max(r.version) INTO newest FROM schedule_rows r
    WHERE r.organization_id = NEW.organization_id AND r.subscription_id = NEW.subscription_id;
  IF NEW.version IS DISTINCT FROM newest THEN
    RAISE EXCEPTION 'a rescheduled row sits beside the paid rows, in their version'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_rescheduled';
  END IF;
  IF NEW.split_from_row_id IS NOT NULL THEN
    SELECT * INTO src FROM schedule_rows r
      WHERE r.organization_id = NEW.organization_id AND r.id = NEW.split_from_row_id
        AND r.subscription_id = NEW.subscription_id;
    IF src.id IS NULL
      OR src.kind::text <> NEW.kind::text
      OR src.instalment_number IS DISTINCT FROM NEW.instalment_number
      OR src.subscription_charge_id IS DISTINCT FROM NEW.subscription_charge_id
      OR src.label <> NEW.label
      OR src.due_on <> NEW.due_on
      OR NEW.amount >= src.amount
      OR src.voided_at IS DISTINCT FROM now()
      OR src.void_reason::text IS DISTINCT FROM 'rescheduled'
    THEN
      RAISE EXCEPTION 'a part row keeps its source row''s label and date, for its paid part'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_rescheduled';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER schedule_rows_rescheduled
  BEFORE INSERT ON schedule_rows
  FOR EACH ROW
  WHEN (NEW.reschedule_id IS NOT NULL)
  EXECUTE FUNCTION schedule_rows_rescheduled();
--> statement-breakpoint

-- A reschedule is written only on an active sale with no cash held, for exactly what it has
-- received (counted receipts), as the sale's next version, starting no earlier than Lagos today,
-- by its own request's last approval (the 0085 pattern): `sales.schedule.reschedule` on this sale,
-- still pending on its last step with an `approve` decision for that step, asked by whoever the
-- reschedule says asked, for the version, months, next due date and received amount it records.
-- Then it is frozen: only updated_at may move. Never deleted.
CREATE FUNCTION schedule_reschedules_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sale_status text;
  sale_currency text;
  sale_rate numeric;
  counted numeric;
  earlier integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a reschedule is kept as recorded'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_reschedules_flow';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) - 'updated_at' IS DISTINCT FROM to_jsonb(OLD) - 'updated_at' THEN
      RAISE EXCEPTION 'a reschedule is recorded once and never changed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_reschedules_flow';
    END IF;
    RETURN NEW;
  END IF;
  SELECT s.status::text, s.currency::text, s.fx_rate INTO sale_status, sale_currency, sale_rate
    FROM subscriptions s
    WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id;
  SELECT coalesce(sum(rc.amount), 0) INTO counted
    FROM receipts rc
    WHERE rc.organization_id = NEW.organization_id AND rc.subscription_id = NEW.subscription_id
      AND rc.status::text <> 'reversed';
  SELECT count(*) INTO earlier
    FROM schedule_reschedules r
    WHERE r.organization_id = NEW.organization_id AND r.subscription_id = NEW.subscription_id;
  IF sale_status IS DISTINCT FROM 'active'
    -- The plan's own currency and rate, and the approval amount at that rate, half up to the kobo
    -- (as `amountNgn`; Postgres rounds numeric half away from zero, the same for these positives).
    OR NEW.currency::text IS DISTINCT FROM sale_currency
    OR NEW.fx_rate IS DISTINCT FROM sale_rate
    OR NEW.amount_ngn <> round(NEW.balance * coalesce(sale_rate, 1), 2)
    OR NEW.from_version <> earlier + 1
    OR NEW.received <> counted
    OR NEW.next_due_on < (now() AT TIME ZONE 'Africa/Lagos')::date
    OR EXISTS (SELECT 1 FROM receipts rc
      WHERE rc.organization_id = NEW.organization_id AND rc.subscription_id = NEW.subscription_id
        AND rc.status::text = 'held')
    OR NOT EXISTS (SELECT 1 FROM approval_requests r
      JOIN approval_decisions d ON d.organization_id = r.organization_id AND d.request_id = r.id
        AND d.position = r.step_count AND d.decision::text = 'approve'
      WHERE r.organization_id = NEW.organization_id AND r.id = NEW.approval_request_id
        AND r.action_key = 'sales.schedule.reschedule'
        AND r.subject_type = 'subscription' AND r.subject_id = NEW.subscription_id
        AND r.status::text = 'pending' AND r.current_step = r.step_count
        AND r.maker_user_id = NEW.requested_by_user_id
        AND r.payload->>'fromVersion' = NEW.from_version::text
        AND r.payload->'inputs'->>'months' = NEW.months::text
        -- to_char, not ::text: the ISO date the payload stores, whatever the session's DateStyle.
        AND r.payload->'inputs'->>'nextDueOn' = to_char(NEW.next_due_on, 'YYYY-MM-DD')
        -- CASE keeps each cast behind the shape test: a malformed figure is a refusal by name.
        AND CASE WHEN r.payload->'money'->>'received' ~ '^[0-9]{1,12}\.[0-9]{2}$'
          THEN (r.payload->'money'->>'received')::numeric = NEW.received ELSE false END
        AND CASE WHEN r.payload->'money'->>'balance' ~ '^[0-9]{1,12}\.[0-9]{2}$'
          THEN (r.payload->'money'->>'balance')::numeric = NEW.balance ELSE false END)
  THEN
    RAISE EXCEPTION 'a reschedule is recorded on an active sale with no cash held, in its currency at its rate, for what it received, as its next version, by its own approved request'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_reschedules_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER schedule_reschedules_flow
  BEFORE INSERT OR UPDATE OR DELETE ON schedule_reschedules
  FOR EACH ROW EXECUTE FUNCTION schedule_reschedules_flow();
--> statement-breakpoint
CREATE TRIGGER schedule_reschedules_no_truncate BEFORE TRUNCATE ON schedule_reschedules
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint

-- At commit, for every reschedule written: the rows carrying its id are exactly as many as it
-- approved (`rows_after`), and those that aren't part rows add up to the balance it spread. Each
-- of its part rows is paid exactly by the allocations moved onto it, and no counted allocation is
-- left unmoved on a row of the sale voided `rescheduled`, so no paid money reads as credit.
CREATE FUNCTION schedule_reschedules_rows() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  written integer;
  spread numeric;
BEGIN
  SELECT count(*), coalesce(sum(r.amount) FILTER (WHERE r.split_from_row_id IS NULL), 0)
    INTO written, spread
    FROM schedule_rows r
    WHERE r.organization_id = NEW.organization_id AND r.reschedule_id = NEW.id;
  IF written <> jsonb_array_length(NEW.rows_after) OR spread <> NEW.balance THEN
    RAISE EXCEPTION 'a reschedule writes the rows it approved, adding up to its balance'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_reschedules_rows';
  END IF;
  IF EXISTS (SELECT 1 FROM schedule_rows p
      WHERE p.organization_id = NEW.organization_id AND p.reschedule_id = NEW.id
        AND p.split_from_row_id IS NOT NULL
        AND p.amount <> (SELECT coalesce(sum(a.amount), 0) FROM receipt_allocations a
          WHERE a.organization_id = p.organization_id AND a.schedule_row_id = p.id
            AND a.moved_from_allocation_id IS NOT NULL))
    OR EXISTS (SELECT 1 FROM schedule_rows v
      JOIN receipt_allocations a ON a.organization_id = v.organization_id
        AND a.schedule_row_id = v.id
      JOIN receipts rc ON rc.organization_id = a.organization_id AND rc.id = a.receipt_id
      WHERE v.organization_id = NEW.organization_id AND v.subscription_id = NEW.subscription_id
        AND v.void_reason::text = 'rescheduled' AND rc.status::text <> 'reversed'
        AND NOT EXISTS (SELECT 1 FROM receipt_allocations m
          WHERE m.organization_id = a.organization_id AND m.moved_from_allocation_id = a.id))
  THEN
    RAISE EXCEPTION 'a reschedule moves every counted allocation of the rows it splits'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_reschedules_rows';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER schedule_reschedules_rows
  AFTER INSERT ON schedule_reschedules
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION schedule_reschedules_rows();
--> statement-breakpoint

-- Idempotent: the default rule *Reschedule a payment plan* (plan §3 item 8, decision 0053), for
-- every organization with an active owner and no rule for the action yet: any amount, one step,
-- Finance, all companies. New organizations get it at sign-up (seedDefaultRules reads the catalog,
-- PR 3). Until the catalog has the key, rules reads skip it (isApprovalActionKey). One statement,
-- as 0085's.
WITH defaults AS MATERIALIZED (
  SELECT o.id AS organization_id, owner.member_id AS owner_member_id, uuidv7() AS rule_id,
    uuidv7() AS finance_step_id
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'sales.schedule.reschedule'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'sales.schedule.reschedule', NULL, true, owner_member_id
  FROM defaults
),
new_steps AS (
  INSERT INTO approval_rule_steps (id, organization_id, rule_id, position)
  SELECT finance_step_id, organization_id, rule_id, 1 FROM defaults
),
audited AS (
  INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
    target_id, target_label, after, metadata)
  SELECT organization_id, NULL, 'System', 'approval_rule.created', 'approval_rule', rule_id,
    'Reschedule a payment plan',
    jsonb_build_object(
      'action', 'Reschedule a payment plan',
      'when', 'Any amount',
      'approvedBy', 'Finance',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'sales.schedule.reschedule',
      'version', 1,
      'migration', '0087_schedule_reschedules_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.finance_step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key = 'finance' AND r.is_system;
