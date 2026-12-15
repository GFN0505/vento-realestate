-- Sales slice 7 PR 5 (plan §3, decision 0051): the guards for ending a sale. The app connects as
-- the table owner, so triggers, not grants, keep these. Each raises check_violation naming itself
-- in CONSTRAINT (isGuardViolation tells guards apart), and pins its search_path.

-- An ending is written while its sale is still offered or active (the status it names), dated from
-- the sale's own date to Lagos today, for exactly what the sale has received (counted receipts:
-- openings and held cash included, reversed ones not), and, with money received, by an approval
-- request for this action on this sale. Then it is frozen: only updated_at may move. Never deleted.
CREATE FUNCTION subscription_endings_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sale_status text;
  sale_date date;
  counted numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an ending is kept as recorded'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'subscription_endings_flow';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) - 'updated_at' IS DISTINCT FROM to_jsonb(OLD) - 'updated_at' THEN
      RAISE EXCEPTION 'an ending is recorded once and never changed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'subscription_endings_flow';
    END IF;
    RETURN NEW;
  END IF;
  SELECT s.status::text, s.subscribed_on INTO sale_status, sale_date
    FROM subscriptions s
    WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id;
  SELECT coalesce(sum(rc.amount), 0) INTO counted
    FROM receipts rc
    WHERE rc.organization_id = NEW.organization_id AND rc.subscription_id = NEW.subscription_id
      AND rc.status::text <> 'reversed';
  IF sale_status IS NULL
    OR sale_status <> NEW.status_before::text
    OR NEW.ended_on < sale_date
    OR NEW.ended_on > (now() AT TIME ZONE 'Africa/Lagos')::date
    OR NEW.received <> counted
    OR (NEW.approval_request_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM approval_requests r
      WHERE r.organization_id = NEW.organization_id AND r.id = NEW.approval_request_id
        AND r.action_key = 'sales.subscription.end'
        AND r.subject_type = 'subscription' AND r.subject_id = NEW.subscription_id))
  THEN
    RAISE EXCEPTION 'an ending is recorded on an open sale, for what it received, by its own request'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'subscription_endings_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER subscription_endings_flow
  BEFORE INSERT OR UPDATE OR DELETE ON subscription_endings
  FOR EACH ROW EXECUTE FUNCTION subscription_endings_flow();
--> statement-breakpoint
CREATE TRIGGER subscription_endings_no_truncate BEFORE TRUNCATE ON subscription_endings
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint

-- At commit, both ways: a cancelled or defaulted sale has its ending of the same kind, and an
-- ending's sale reads its kind; an ending with money received has its refund for exactly that
-- amount (written by payments in the same transaction). Fires on any status move of a sale and on
-- every ending written.
CREATE FUNCTION subscriptions_ended_has_ending() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  org_id uuid := NEW.organization_id;
  sub_id uuid;
  sale_status text;
  ending subscription_endings%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME = 'subscriptions' THEN
    sub_id := NEW.id;
  ELSE
    sub_id := NEW.subscription_id;
  END IF;
  SELECT s.status::text INTO sale_status FROM subscriptions s
    WHERE s.organization_id = org_id AND s.id = sub_id;
  SELECT * INTO ending FROM subscription_endings e
    WHERE e.organization_id = org_id AND e.subscription_id = sub_id;
  IF (sale_status IN ('cancelled', 'defaulted')) <> (ending.id IS NOT NULL)
    OR (ending.id IS NOT NULL AND ending.kind::text <> sale_status)
  THEN
    RAISE EXCEPTION 'a sale is cancelled or defaulted exactly when its ending of that kind is recorded'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_ended_has_ending';
  END IF;
  IF ending.id IS NOT NULL AND ending.received > 0 AND NOT EXISTS (SELECT 1 FROM refunds f
      WHERE f.organization_id = org_id AND f.ending_id = ending.id
        AND f.received = ending.received)
  THEN
    RAISE EXCEPTION 'an ending with money received has its refund'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_ended_has_ending';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER subscriptions_ended_has_ending
  AFTER UPDATE OF status ON subscriptions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION subscriptions_ended_has_ending();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER subscriptions_ended_has_ending
  AFTER INSERT ON subscription_endings
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION subscriptions_ended_has_ending();
--> statement-breakpoint

-- Once a sale has ended, its receipts can't be reversed (question 3): the refund was worked out
-- from them and frozen, so a reversal afterwards would pay back money the developer no longer
-- holds. Refuses the reversal record and the receipt's move to `reversed`. Backs up the service
-- and the reversal plug-in's execute, which both refuse first with words.
CREATE FUNCTION receipts_sale_not_ended() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sub_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'receipts' THEN
    sub_id := NEW.subscription_id;
  ELSE
    SELECT rc.subscription_id INTO sub_id FROM receipts rc
      WHERE rc.organization_id = NEW.organization_id AND rc.id = NEW.receipt_id;
  END IF;
  IF EXISTS (SELECT 1 FROM subscriptions s
    WHERE s.organization_id = NEW.organization_id AND s.id = sub_id
      AND s.status::text IN ('cancelled', 'defaulted'))
  THEN
    RAISE EXCEPTION 'an ended sale''s receipts can''t be reversed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_sale_not_ended';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER receipts_sale_not_ended
  BEFORE INSERT ON receipt_reversals
  FOR EACH ROW EXECUTE FUNCTION receipts_sale_not_ended();
--> statement-breakpoint
CREATE TRIGGER receipts_sale_not_ended
  BEFORE UPDATE OF status ON receipts
  FOR EACH ROW
  WHEN (NEW.status::text = 'reversed' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION receipts_sale_not_ended();
--> statement-breakpoint

-- refund_payments_fit (0083), with the day tightened: a refund is paid back no earlier than the
-- ending took effect (the refund didn't exist before it), and no later than Lagos today.
CREATE OR REPLACE FUNCTION refund_payments_fit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  refund_due numeric;
  paid_so_far numeric;
  ended_on date;
  account_archived timestamptz;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a refund payment is kept as recorded'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'refund_payments_fit';
  END IF;
  SELECT r.due INTO refund_due
    FROM refunds r
    WHERE r.organization_id = NEW.organization_id AND r.id = NEW.refund_id
    FOR UPDATE;
  SELECT coalesce(sum(p.amount), 0) INTO paid_so_far
    FROM refund_payments p
    WHERE p.organization_id = NEW.organization_id AND p.refund_id = NEW.refund_id;
  SELECT e.ended_on INTO ended_on
    FROM refunds r
    JOIN subscription_endings e ON e.organization_id = r.organization_id AND e.id = r.ending_id
    WHERE r.organization_id = NEW.organization_id AND r.id = NEW.refund_id;
  SELECT a.archived_at INTO account_archived
    FROM collection_accounts a
    WHERE a.organization_id = NEW.organization_id AND a.id = NEW.collection_account_id;
  IF refund_due IS NULL
    OR ended_on IS NULL
    OR paid_so_far + NEW.amount > refund_due
    OR account_archived IS NOT NULL
    OR NEW.paid_on > (now() AT TIME ZONE 'Africa/Lagos')::date
    OR NEW.paid_on < ended_on
  THEN
    RAISE EXCEPTION 'a refund payment fits what is still due, from a live account, on a day that fits'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'refund_payments_fit';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- Idempotent: the default rule *Cancel or default a subscription* (plan §4, decision 0051), for
-- every organization with an active owner and no rule for the action yet: any amount, step 1
-- Finance, step 2 Owner, all companies. New organizations get it at sign-up (seedDefaultRules
-- reads the same catalog values). One statement, as 0062's.
WITH defaults AS MATERIALIZED (
  SELECT o.id AS organization_id, owner.member_id AS owner_member_id, uuidv7() AS rule_id,
    uuidv7() AS finance_step_id, uuidv7() AS owner_step_id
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'sales.subscription.end'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'sales.subscription.end', NULL, true, owner_member_id
  FROM defaults
),
new_steps AS (
  INSERT INTO approval_rule_steps (id, organization_id, rule_id, position)
  SELECT finance_step_id, organization_id, rule_id, 1 FROM defaults
  UNION ALL
  SELECT owner_step_id, organization_id, rule_id, 2 FROM defaults
),
audited AS (
  INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
    target_id, target_label, after, metadata)
  SELECT organization_id, NULL, 'System', 'approval_rule.created', 'approval_rule', rule_id,
    'Cancel or default a subscription',
    jsonb_build_object(
      'action', 'Cancel or default a subscription',
      'when', 'Any amount',
      'approvedBy', 'Finance → Owner',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'sales.subscription.end',
      'version', 1,
      'migration', '0085_subscription_endings_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.finance_step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key = 'finance' AND r.is_system
UNION ALL
SELECT d.organization_id, d.owner_step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key = 'owner' AND r.is_system;
