-- Finance slice 8 PR 5 (decision 0082, owner 29 Dec): voiding an approved bill is maker-checker.
-- No table changes: the void request is an approval request (`finance.bill.void`) on the bill, and
-- the bill is untouched until its last approval. Two things here:
--   1. A guard: an approved bill whose void waits for approval is never paid, in part or in full
--      (slice 9). The service checks first under the same locks (seam.ts `voidWaitingFor`); this
--      only stops a raw write or a forgotten path. Sets its search_path, reads only NEW's organization and
--      raises check_violation naming the guard in CONSTRAINT, as 0108's.
--   2. The default rule *Void an approved bill* for every organization that has none yet.

CREATE FUNCTION vendor_bills_void_pending() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM approval_requests q
      WHERE q.organization_id = NEW.organization_id AND q.action_key = 'finance.bill.void'
        AND q.subject_type = 'vendor_bill' AND q.subject_id = NEW.id
        AND q.status::text = 'pending') THEN
    RAISE EXCEPTION 'a bill whose void waits for approval is never paid'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_bills_void_pending',
        DETAIL = 'void_pending';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vendor_bills_void_pending
  BEFORE UPDATE OF status ON vendor_bills
  FOR EACH ROW
  WHEN (OLD.status::text = 'approved' AND NEW.status::text IN ('part_paid', 'paid'))
  EXECUTE FUNCTION vendor_bills_void_pending();
--> statement-breakpoint
-- Idempotent: the default rule *Void an approved bill* (decision 0082), for every organization
-- with an active owner and no rule for the action yet: any amount, one step, Finance or Owner,
-- all companies, the same as *Approve a bill*. New organizations get it at sign-up
-- (seedDefaultRules reads the catalog). One statement, as 0108's.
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'finance.bill.void'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'finance.bill.void', NULL, true, owner_member_id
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
    'Void an approved bill',
    jsonb_build_object(
      'action', 'Void an approved bill',
      'when', 'Any amount',
      'approvedBy', 'Finance or Owner',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'finance.bill.void',
      'version', 1,
      'migration', '0109_bill_void_approval')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key IN ('finance', 'owner')
  AND r.is_system;
