-- Sales slice 3 (plan §3) and payments' schedule rows (payments plan §3): reservations,
-- subscriptions, their charges, letters, letter terms and schedule rows. The app connects as the
-- table owner, so triggers, not grants, keep these. Each raises check_violation naming itself in
-- CONSTRAINT (isGuardViolation tells them apart), and every function pins its search_path, as
-- 0055's do. 0056 ran in this same transaction and added a value to file_purpose, so statuses are
-- compared as text throughout.

-- A new sale never lands on an archived project or a project of an archived company (backs up
-- assertWritable); letter terms of such a project don't change either. 0047's function, reused.
CREATE TRIGGER sales_children_writable
  BEFORE INSERT ON reservations
  FOR EACH ROW EXECUTE FUNCTION sales_children_writable();
--> statement-breakpoint
CREATE TRIGGER sales_children_writable
  BEFORE INSERT ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION sales_children_writable();
--> statement-breakpoint
CREATE TRIGGER sales_children_writable
  BEFORE INSERT OR UPDATE ON project_letter_terms
  FOR EACH ROW EXECUTE FUNCTION sales_children_writable();
--> statement-breakpoint
-- Reservations, subscriptions, letters and schedule rows are history: ended, voided or
-- superseded, never removed. Charges and letter terms too.
CREATE FUNCTION sales_history_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% rows are kept: end, void or supersede them instead', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_history_kept';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_history_kept BEFORE DELETE ON reservations
  FOR EACH ROW EXECUTE FUNCTION sales_history_kept();
--> statement-breakpoint
CREATE TRIGGER sales_history_kept BEFORE DELETE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION sales_history_kept();
--> statement-breakpoint
CREATE TRIGGER sales_history_kept BEFORE DELETE ON subscription_charges
  FOR EACH ROW EXECUTE FUNCTION sales_history_kept();
--> statement-breakpoint
CREATE TRIGGER sales_history_kept BEFORE DELETE ON sales_documents
  FOR EACH ROW EXECUTE FUNCTION sales_history_kept();
--> statement-breakpoint
CREATE TRIGGER sales_history_kept BEFORE DELETE ON project_letter_terms
  FOR EACH ROW EXECUTE FUNCTION sales_history_kept();
--> statement-breakpoint
CREATE TRIGGER sales_history_kept BEFORE DELETE ON schedule_rows
  FOR EACH ROW EXECUTE FUNCTION sales_history_kept();
--> statement-breakpoint
-- A reservation's moves (plan §2): active → converted | released | expired, and released → active
-- only as Undo (a person's release, within 15 minutes, its time not passed, same end time). What
-- it holds (unit, buyer, author) never changes; the end time moves only by its one extension or
-- when a discount request starts holding the unit.
CREATE FUNCTION reservations_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was text := OLD.status::text;
  now_status text := NEW.status::text;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.note IS DISTINCT FROM OLD.note
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.extended_at IS NOT NULL AND (NEW.extended_at IS DISTINCT FROM OLD.extended_at
      OR NEW.extended_by_user_id IS DISTINCT FROM OLD.extended_by_user_id
      OR NEW.extension_reason IS DISTINCT FROM OLD.extension_reason))
    OR (OLD.approval_request_id IS NOT NULL
      AND NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id
      -- Owner decision C (9 Dec 2026): a rejected discount gives the buyer's earlier hold back as
      -- it was, once its request has ended (never while it waits, never another request).
      AND NOT (NEW.approval_request_id IS NULL AND was = 'active' AND now_status = 'active'
        AND NEW.held_until = OLD.held_until
        AND NOT EXISTS (SELECT 1 FROM approval_requests q
          WHERE q.organization_id = OLD.organization_id AND q.id = OLD.approval_request_id
            AND q.status = 'pending')))
  THEN
    RAISE EXCEPTION 'a reservation keeps its unit, buyer, author, extension and request'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'reservations_flow';
  END IF;
  IF NEW.held_until IS DISTINCT FROM OLD.held_until AND NOT (
    was = 'active' AND now_status = 'active' AND (
      (OLD.extended_at IS NULL AND NEW.extended_at IS NOT NULL AND NEW.held_until > OLD.held_until)
      OR (OLD.approval_request_id IS NULL AND NEW.approval_request_id IS NOT NULL)))
  THEN
    RAISE EXCEPTION 'a reservation''s end time moves only by its one extension or a discount hold'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'reservations_flow';
  END IF;
  IF was = now_status THEN
    IF was <> 'active' AND (NEW.ended_at IS DISTINCT FROM OLD.ended_at
      OR NEW.ended_by_user_id IS DISTINCT FROM OLD.ended_by_user_id
      OR NEW.released_reason IS DISTINCT FROM OLD.released_reason
      OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
      OR NEW.extended_at IS DISTINCT FROM OLD.extended_at
      OR NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id)
    THEN
      RAISE EXCEPTION 'an ended reservation does not change'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'reservations_flow';
    END IF;
    RETURN NEW;
  END IF;
  IF was = 'active' AND now_status IN ('converted', 'released', 'expired') THEN
    RETURN NEW;
  END IF;
  IF was = 'released' AND now_status = 'active'
    AND OLD.released_reason::text = 'person'
    AND OLD.ended_at > now() - interval '15 minutes'
    AND OLD.held_until > now()
    AND NEW.held_until = OLD.held_until
    AND NEW.subscription_id IS NULL
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a reservation cannot move from % to %', was, now_status
    USING ERRCODE = 'check_violation', CONSTRAINT = 'reservations_flow';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER reservations_flow
  BEFORE UPDATE ON reservations
  FOR EACH ROW EXECUTE FUNCTION reservations_flow();
--> statement-breakpoint
-- A subscription's money, plan, party and project never change after it's made (decision 0042:
-- payments read them). Status moves (plan §2): offered → active | lapsed | cancelled; active →
-- completed | cancelled | defaulted (slice 7's moves allowed now). The offer date moves only
-- forward, while offered, with a fresh extension stamp.
CREATE FUNCTION subscriptions_flow() RETURNS trigger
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
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.number IS DISTINCT FROM OLD.number
    OR NEW.sales_agent_user_id IS DISTINCT FROM OLD.sales_agent_user_id
    OR NEW.subscribed_on IS DISTINCT FROM OLD.subscribed_on
    OR NEW.offer_first_until IS DISTINCT FROM OLD.offer_first_until
    OR NEW.price_list_id IS DISTINCT FROM OLD.price_list_id
    OR NEW.list_price IS DISTINCT FROM OLD.list_price
    OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
    OR NEW.discount_percent_entered IS DISTINCT FROM OLD.discount_percent_entered
    OR NEW.discount_reason IS DISTINCT FROM OLD.discount_reason
    OR NEW.discount_note IS DISTINCT FROM OLD.discount_note
    OR NEW.discount_basis IS DISTINCT FROM OLD.discount_basis
    OR NEW.discount_approval_request_id IS DISTINCT FROM OLD.discount_approval_request_id
    OR NEW.plan_template_id IS DISTINCT FROM OLD.plan_template_id
    OR NEW.plan_name IS DISTINCT FROM OLD.plan_name
    OR NEW.plan_price_change_percent IS DISTINCT FROM OLD.plan_price_change_percent
    OR NEW.plan_price_change_amount IS DISTINCT FROM OLD.plan_price_change_amount
    OR NEW.deposit_min_percent IS DISTINCT FROM OLD.deposit_min_percent
    OR NEW.plan_max_months IS DISTINCT FROM OLD.plan_max_months
    OR NEW.deposit_amount IS DISTINCT FROM OLD.deposit_amount
    OR NEW.months IS DISTINCT FROM OLD.months
    OR NEW.first_instalment_on IS DISTINCT FROM OLD.first_instalment_on
    OR NEW.contract_price_ngn IS DISTINCT FROM OLD.contract_price_ngn
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.contract_price IS DISTINCT FROM OLD.contract_price
    OR NEW.fx_rate IS DISTINCT FROM OLD.fx_rate
    OR NEW.fx_rate_source IS DISTINCT FROM OLD.fx_rate_source
    OR NEW.fx_rate_date IS DISTINCT FROM OLD.fx_rate_date
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.activated_at IS NOT NULL AND NEW.activated_at IS DISTINCT FROM OLD.activated_at)
    OR (OLD.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at)
    OR (OLD.lapsed_at IS NOT NULL AND NEW.lapsed_at IS DISTINCT FROM OLD.lapsed_at)
  THEN
    RAISE EXCEPTION 'a subscription''s price, plan, buyer and unit never change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_flow';
  END IF;
  IF NEW.offer_valid_until IS DISTINCT FROM OLD.offer_valid_until
    OR NEW.offer_extended_at IS DISTINCT FROM OLD.offer_extended_at
    OR NEW.offer_extended_by_user_id IS DISTINCT FROM OLD.offer_extended_by_user_id
    OR NEW.offer_extension_reason IS DISTINCT FROM OLD.offer_extension_reason
  THEN
    IF NOT (was = 'offered' AND now_status = 'offered'
      AND NEW.offer_extended_at IS NOT NULL
      AND NEW.offer_extended_at IS DISTINCT FROM OLD.offer_extended_at
      AND NEW.offer_valid_until > OLD.offer_valid_until)
    THEN
      RAISE EXCEPTION 'an offer moves only forward, while offered, by an extension'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_flow';
    END IF;
  END IF;
  IF was = now_status
    OR (was = 'offered' AND now_status IN ('active', 'lapsed', 'cancelled'))
    OR (was = 'active' AND now_status IN ('completed', 'cancelled', 'defaulted'))
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a subscription cannot move from % to %', was, now_status
    USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_flow';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER subscriptions_flow
  BEFORE UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION subscriptions_flow();
--> statement-breakpoint
-- Charges are copied once when the sale is made: append-only.
CREATE FUNCTION subscription_charges_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'a subscription''s charges never change'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'subscription_charges_append_only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER subscription_charges_append_only
  BEFORE UPDATE ON subscription_charges
  FOR EACH ROW EXECUTE FUNCTION subscription_charges_append_only();
--> statement-breakpoint
-- A letter's snapshot, number, version and kind are what was issued: frozen. Its file is set
-- once (the render after commit), its "Void" re-render once, and its status moves issued →
-- superseded | void only.
CREATE FUNCTION sales_documents_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.number IS DISTINCT FROM OLD.number
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
    OR NEW.issued_by_user_id IS DISTINCT FROM OLD.issued_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.file_id IS NOT NULL AND NEW.file_id IS DISTINCT FROM OLD.file_id)
    OR (OLD.void_file_id IS NOT NULL AND NEW.void_file_id IS DISTINCT FROM OLD.void_file_id)
    OR (OLD.voided_at IS NOT NULL AND (NEW.voided_at IS DISTINCT FROM OLD.voided_at
      OR NEW.void_reason IS DISTINCT FROM OLD.void_reason))
    OR (NEW.status::text IS DISTINCT FROM OLD.status::text AND NOT (
      OLD.status::text = 'issued' AND NEW.status::text IN ('superseded', 'void')))
  THEN
    RAISE EXCEPTION 'an issued letter does not change; issue a new version or void it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_documents_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_documents_fixed
  BEFORE UPDATE ON sales_documents
  FOR EACH ROW EXECUTE FUNCTION sales_documents_fixed();
--> statement-breakpoint
-- A letter's stored files are letter PDFs of this organization, nothing else.
CREATE FUNCTION sales_documents_file_purpose() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF (NEW.file_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM files f
      WHERE f.organization_id = NEW.organization_id AND f.id = NEW.file_id
        AND f.purpose::text = 'letter_of_offer_pdf'))
    OR (NEW.void_file_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM files f
      WHERE f.organization_id = NEW.organization_id AND f.id = NEW.void_file_id
        AND f.purpose::text = 'letter_of_offer_pdf'))
  THEN
    RAISE EXCEPTION 'a letter''s file must be a letter of offer PDF'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_documents_file_purpose';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_documents_file_purpose
  BEFORE INSERT OR UPDATE OF file_id, void_file_id ON sales_documents
  FOR EACH ROW EXECUTE FUNCTION sales_documents_file_purpose();
--> statement-breakpoint
-- A unit's status moves (Sales plan §2): available ⇄ not_released (slice 1), available ⇄
-- reserved, reserved → subscribed (slice 3), subscribed → allocated (slice 6), allocated →
-- handed_over (R4), and a sale ended in slice 7 frees it (subscribed | allocated → available).
CREATE FUNCTION units_status_moves() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was text := OLD.status::text;
  now_status text := NEW.status::text;
BEGIN
  IF was = now_status
    OR (was = 'available' AND now_status IN ('not_released', 'reserved'))
    OR (was = 'not_released' AND now_status = 'available')
    OR (was = 'reserved' AND now_status IN ('available', 'subscribed'))
    OR (was = 'subscribed' AND now_status IN ('allocated', 'available'))
    OR (was = 'allocated' AND now_status IN ('handed_over', 'available'))
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a unit cannot move from % to %', was, now_status
    USING ERRCODE = 'check_violation', CONSTRAINT = 'units_status_moves';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER units_status_moves
  BEFORE UPDATE OF status ON units
  FOR EACH ROW EXECUTE FUNCTION units_status_moves();
--> statement-breakpoint
-- Payments' schedule rows (payments plan §3): what a row belongs to, its kind, amount and order
-- never change. Two things may: the due date of the version-1 deposit and of charges due with it
-- (every live row on an outright plan), while the subscription is offered (Extend offer, payments question 13); and the void stamp,
-- once.
CREATE FUNCTION schedule_rows_fixed() RETURNS trigger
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
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.voided_at IS NOT NULL AND (NEW.voided_at IS DISTINCT FROM OLD.voided_at
      OR NEW.void_reason IS DISTINCT FROM OLD.void_reason))
  THEN
    RAISE EXCEPTION 'a schedule row never changes but for its deposit date and its void stamp'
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
CREATE TRIGGER schedule_rows_fixed
  BEFORE UPDATE ON schedule_rows
  FOR EACH ROW EXECUTE FUNCTION schedule_rows_fixed();
--> statement-breakpoint
-- At commit, for every subscription touched: the live rows of its newest schedule version sum to
-- its contract price plus its charges (payments plan §3). A schedule voided whole (a lapse) has
-- no live rows and passes; an open subscription must have its schedule.
CREATE FUNCTION schedule_rows_balance() RETURNS trigger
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
  SELECT max(r.version) INTO newest FROM schedule_rows r
    WHERE r.organization_id = org_id AND r.subscription_id = sub_id;
  SELECT count(*), coalesce(sum(r.amount), 0) INTO live_count, live_sum FROM schedule_rows r
    WHERE r.organization_id = org_id AND r.subscription_id = sub_id
      AND r.version = newest AND r.voided_at IS NULL;
  IF (live_count = 0 AND open_sale) OR (live_count > 0 AND live_sum <> expected) THEN
    RAISE EXCEPTION 'a schedule must add up to the contract price plus charges'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_balance';
  END IF;
  -- Each charge has exactly one live row of the newest version, for exactly its amount.
  IF live_count > 0 AND EXISTS (
    SELECT 1 FROM subscription_charges c
    WHERE c.organization_id = org_id AND c.subscription_id = sub_id
      AND (SELECT count(*) FILTER (WHERE r.amount = c.amount) = 1 AND count(*) = 1
        FROM schedule_rows r
        WHERE r.organization_id = org_id AND r.subscription_id = sub_id
          AND r.subscription_charge_id = c.id AND r.version = newest
          AND r.voided_at IS NULL) IS NOT TRUE)
  THEN
    RAISE EXCEPTION 'each charge has one schedule row for its amount'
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
CREATE CONSTRAINT TRIGGER schedule_rows_balance
  AFTER INSERT OR UPDATE ON schedule_rows
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION schedule_rows_balance();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER schedule_rows_balance
  AFTER INSERT ON subscriptions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION schedule_rows_balance();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too (0047's function).
CREATE TRIGGER reservations_no_truncate BEFORE TRUNCATE ON reservations
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
CREATE TRIGGER subscriptions_no_truncate BEFORE TRUNCATE ON subscriptions
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
CREATE TRIGGER subscription_charges_no_truncate BEFORE TRUNCATE ON subscription_charges
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
CREATE TRIGGER sales_documents_no_truncate BEFORE TRUNCATE ON sales_documents
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
CREATE TRIGGER project_letter_terms_no_truncate BEFORE TRUNCATE ON project_letter_terms
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
CREATE TRIGGER schedule_rows_no_truncate BEFORE TRUNCATE ON schedule_rows
  FOR EACH STATEMENT EXECUTE FUNCTION payments_no_truncate();
--> statement-breakpoint
-- Idempotent: the default rule *Give a discount above the limit* (plan §6), for every
-- organization with an active owner and no rule for the action yet: any amount, step 1 Owner,
-- all companies. Owners already have Approve in Sales. New organizations get it at sign-up
-- (seedDefaultRules reads the same catalog values). One statement, as 0047's.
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'sales.discount.approve'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'sales.discount.approve', NULL, true, owner_member_id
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
    'Give a discount above the limit',
    jsonb_build_object(
      'action', 'Give a discount above the limit',
      'when', 'Any amount',
      'approvedBy', 'Owner',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'sales.discount.approve',
      'version', 1,
      'migration', '0057_subscriptions_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key = 'owner' AND r.is_system;
