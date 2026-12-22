-- Requests and purchase orders (Projects & site slice 4 PR 4, plan §2, §4). The app connects as
-- the table owner, so triggers, not grants, keep these. Each raises check_violation naming itself
-- in CONSTRAINT (isGuardViolation tells them apart), and every function pins its search_path, as
-- 0035's do. 0042 added the new enums in this same transaction, so every statement here compares
-- statuses as text (Postgres refuses a new enum value used in the transaction that added it).

-- The PO machine (plan §2). A PO is born a draft; it is approved only by the engine (below), then
-- received, closed or cancelled. A reversal of goods received (PR 6) may step back to approved or
-- partly received. Closed and cancelled are final.
CREATE FUNCTION purchase_orders_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was text;
  now_is text := NEW.status::text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF now_is <> 'draft' THEN
      RAISE EXCEPTION 'a purchase order starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_orders_flow';
    END IF;
    RETURN NEW;
  END IF;
  was := OLD.status::text;
  IF was = now_is THEN
    RETURN NEW;
  END IF;
  IF NOT (
    (was = 'draft' AND now_is IN ('approved', 'cancelled'))
    OR (was = 'approved' AND now_is IN ('partially_received', 'received', 'closed', 'cancelled'))
    OR (was = 'partially_received' AND now_is IN ('approved', 'received', 'closed'))
    OR (was = 'received' AND now_is IN ('approved', 'partially_received'))
  ) THEN
    RAISE EXCEPTION 'a purchase order cannot move from % to %', was, now_is
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_orders_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_orders_flow
  BEFORE INSERT OR UPDATE ON purchase_orders
  FOR EACH ROW EXECUTE FUNCTION purchase_orders_flow();
--> statement-breakpoint
-- Approval happens in the engine's execute only (plan §7): with a rule, the approving
-- transaction's request for this PO (its last step approved, still pending until the engine
-- finishes it, at the version that was asked); without one, no rule may cover the PO's company
-- and total (company rules first, as matchRule reads them). A raw update can't issue a PO.
CREATE FUNCTION purchase_orders_approved_by_engine() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  own_rules boolean;
BEGIN
  IF NOT (OLD.status::text = 'draft' AND NEW.status::text = 'approved') THEN
    RETURN NEW;
  END IF;
  IF NEW.approval_basis::text = 'rule' THEN
    IF NOT EXISTS (
      SELECT 1 FROM approval_requests r
      JOIN approval_decisions d ON d.organization_id = r.organization_id AND d.request_id = r.id
        AND d.position = r.step_count AND d.decision::text = 'approve'
      WHERE r.organization_id = NEW.organization_id AND r.id = NEW.approval_request_id
        AND r.action_key = 'projects.po.approve'
        AND r.subject_type = 'purchase_order' AND r.subject_id = NEW.id
        AND r.status::text = 'pending' AND r.current_step = r.step_count
        AND (r.payload->>'version')::int = OLD.version
    ) THEN
      RAISE EXCEPTION 'a purchase order is approved only by its approved request'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_orders_approved_by_engine';
    END IF;
    RETURN NEW;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM approval_rules r
    JOIN approval_rule_entities e ON e.organization_id = r.organization_id AND e.rule_id = r.id
    WHERE r.organization_id = NEW.organization_id AND r.action_key = 'projects.po.approve'
      AND NOT r.applies_to_all AND e.entity_id = NEW.entity_id
  ) INTO own_rules;
  IF EXISTS (
    SELECT 1 FROM approval_rules r
    WHERE r.organization_id = NEW.organization_id AND r.action_key = 'projects.po.approve'
      AND (r.min_amount IS NULL OR NEW.total > r.min_amount)
      AND CASE WHEN own_rules THEN NOT r.applies_to_all AND EXISTS (
          SELECT 1 FROM approval_rule_entities e
          WHERE e.organization_id = r.organization_id AND e.rule_id = r.id
            AND e.entity_id = NEW.entity_id)
        ELSE r.applies_to_all END
  ) THEN
    RAISE EXCEPTION 'a rule covers this purchase order, so it needs its approval'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_orders_approved_by_engine';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_orders_approved_by_engine
  BEFORE UPDATE OF status ON purchase_orders
  FOR EACH ROW EXECUTE FUNCTION purchase_orders_approved_by_engine();
--> statement-breakpoint
-- Approved POs don't change (plan §2): the vendor, project, company, dates, delivery details and
-- money are fixed once out of draft, and so is how it was approved. The PDF is recorded once.
-- Nothing ever moves a PO to another organization, number or author.
CREATE FUNCTION purchase_orders_fixed_after_draft() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.reference IS DISTINCT FROM OLD.reference
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.status::text <> 'draft' AND (
      NEW.vendor_id IS DISTINCT FROM OLD.vendor_id
      OR NEW.po_date IS DISTINCT FROM OLD.po_date
      OR NEW.deliver_by IS DISTINCT FROM OLD.deliver_by
      OR NEW.area_id IS DISTINCT FROM OLD.area_id
      OR NEW.site_contact_name IS DISTINCT FROM OLD.site_contact_name
      OR NEW.site_contact_phone IS DISTINCT FROM OLD.site_contact_phone
      OR NEW.payment_terms IS DISTINCT FROM OLD.payment_terms
      OR NEW.currency IS DISTINCT FROM OLD.currency
      OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
      OR NEW.vat_amount IS DISTINCT FROM OLD.vat_amount
      OR NEW.total IS DISTINCT FROM OLD.total
      OR NEW.vat_rule_id IS DISTINCT FROM OLD.vat_rule_id
      OR NEW.vat_rate IS DISTINCT FROM OLD.vat_rate
      OR NEW.version IS DISTINCT FROM OLD.version))
    OR (OLD.approved_at IS NOT NULL AND (
      NEW.approved_at IS DISTINCT FROM OLD.approved_at
      OR NEW.approved_by_user_id IS DISTINCT FROM OLD.approved_by_user_id
      OR NEW.approval_basis IS DISTINCT FROM OLD.approval_basis
      OR NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id
      OR NEW.issued_snapshot IS DISTINCT FROM OLD.issued_snapshot))
    OR (OLD.pdf_file_id IS NOT NULL AND NEW.pdf_file_id IS DISTINCT FROM OLD.pdf_file_id)
    OR (OLD.closed_at IS NOT NULL AND (NEW.closed_at IS DISTINCT FROM OLD.closed_at
      OR NEW.closed_reason IS DISTINCT FROM OLD.closed_reason))
    OR (OLD.cancelled_at IS NOT NULL AND (NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
      OR NEW.cancelled_reason IS DISTINCT FROM OLD.cancelled_reason))
  THEN
    RAISE EXCEPTION 'an issued purchase order does not change: raise another PO'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_orders_fixed_after_draft';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_orders_fixed_after_draft
  BEFORE UPDATE ON purchase_orders
  FOR EACH ROW EXECUTE FUNCTION purchase_orders_fixed_after_draft();
--> statement-breakpoint
-- A PO is a record: cancelled, never deleted. Its PDF is the generated PO document, never an upload.
CREATE FUNCTION purchase_orders_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a purchase order is cancelled, never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_orders_never_deleted';
  END IF;
  IF NEW.pdf_file_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM files f
    WHERE f.organization_id = NEW.organization_id AND f.id = NEW.pdf_file_id
      AND f.purpose::text = 'purchase_order_pdf')
  THEN
    RAISE EXCEPTION 'a purchase order''s PDF must be a generated purchase order document'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_orders_never_deleted';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_orders_never_deleted
  BEFORE UPDATE OF pdf_file_id OR DELETE ON purchase_orders
  FOR EACH ROW EXECUTE FUNCTION purchase_orders_never_deleted();
--> statement-breakpoint
-- A PO's lines (and so its money) change only while it's a draft. Execute captures each line's
-- library rate before it sets the PO approved, so that still happens on a draft.
CREATE FUNCTION purchase_order_lines_draft_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  po_id uuid;
  po_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    po_id := OLD.purchase_order_id;
  ELSE
    po_id := NEW.purchase_order_id;
  END IF;
  SELECT p.status::text INTO po_status FROM purchase_orders p WHERE p.id = po_id;
  IF po_status IS DISTINCT FROM 'draft'
    OR (TG_OP = 'UPDATE' AND (NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id
      OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.project_id IS DISTINCT FROM OLD.project_id))
  THEN
    RAISE EXCEPTION 'a purchase order''s lines change only while it is a draft'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_order_lines_draft_only';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_draft_only
  BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_lines
  FOR EACH ROW EXECUTE FUNCTION purchase_order_lines_draft_only();
--> statement-breakpoint
-- A PO's subtotal is the sum of its lines' amounts, checked at commit (as 0035's phase budgets),
-- so a write that changed lines without the PO's money can't commit. VAT and the total follow
-- from the subtotal by the table's own checks.
CREATE FUNCTION purchase_order_subtotal_check(p_po uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  po record;
  summed numeric;
BEGIN
  SELECT p.subtotal, p.organization_id, p.project_id INTO po FROM purchase_orders p WHERE p.id = p_po;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT coalesce(sum(l.amount), 0) INTO summed FROM purchase_order_lines l
    WHERE l.purchase_order_id = p_po;
  IF po.subtotal <> summed THEN
    RAISE EXCEPTION 'a purchase order''s subtotal must equal the sum of its lines (% <> %)',
      po.subtotal, summed
      USING ERRCODE = 'check_violation', CONSTRAINT = 'purchase_order_subtotal_matches';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION purchase_order_subtotal_matches() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'purchase_orders' THEN
    PERFORM purchase_order_subtotal_check(NEW.id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM purchase_order_subtotal_check(OLD.purchase_order_id);
  ELSE
    PERFORM purchase_order_subtotal_check(NEW.purchase_order_id);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER purchase_order_subtotal_matches
  AFTER INSERT OR UPDATE OR DELETE ON purchase_order_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION purchase_order_subtotal_matches();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER purchase_order_subtotal_matches
  AFTER INSERT OR UPDATE OF subtotal ON purchase_orders
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION purchase_order_subtotal_matches();
--> statement-breakpoint
-- A request is cancelled, never deleted, and keeps its project, number and requester.
CREATE FUNCTION material_requests_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.reference IS DISTINCT FROM OLD.reference
    OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR OLD.status::text = 'cancelled'
  THEN
    RAISE EXCEPTION 'a material request is cancelled, never deleted, and keeps its number'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'material_requests_never_deleted';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER material_requests_never_deleted
  BEFORE UPDATE OR DELETE ON material_requests
  FOR EACH ROW EXECUTE FUNCTION material_requests_never_deleted();
--> statement-breakpoint
-- A request line is what was asked for: only the PO line ordering it changes. It's deleted only
-- while its request is open and it isn't on a PO (an edit of the request).
CREATE FUNCTION material_request_lines_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.purchase_order_line_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM material_requests r
      WHERE r.id = OLD.request_id AND r.status::text = 'open')
    THEN
      RAISE EXCEPTION 'a request line is removed only while its request is open and not on a PO'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'material_request_lines_fixed';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.request_id IS DISTINCT FROM OLD.request_id
    OR NEW.position IS DISTINCT FROM OLD.position
    OR NEW.boq_item_id IS DISTINCT FROM OLD.boq_item_id
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.unit IS DISTINCT FROM OLD.unit
    OR NEW.quantity IS DISTINCT FROM OLD.quantity
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a request line keeps what was asked for'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'material_request_lines_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER material_request_lines_fixed
  BEFORE UPDATE OR DELETE ON material_request_lines
  FOR EACH ROW EXECUTE FUNCTION material_request_lines_fixed();
--> statement-breakpoint
-- 0033's rule, extended to purchasing: nothing under an archived project, or a project of an
-- archived company, is added, changed or removed, except the stored PDF of a PO issued before
-- (decision 0037: an issued document stays downloadable).
CREATE OR REPLACE FUNCTION project_children_writable() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  row_project uuid;
  frozen boolean;
BEGIN
  -- Nested IFs: PL/pgSQL plans an expression when it first runs, so a branch that names a
  -- column only some of these tables have is planned only for those tables.
  IF TG_TABLE_NAME = 'milestone_evidence' THEN
    IF TG_OP = 'DELETE' THEN
      SELECT m.project_id INTO row_project FROM project_milestones m WHERE m.id = OLD.milestone_id;
    ELSE
      SELECT m.project_id INTO row_project FROM project_milestones m WHERE m.id = NEW.milestone_id;
    END IF;
  ELSIF TG_TABLE_NAME = 'diary_photos' THEN
    IF TG_OP = 'DELETE' THEN
      SELECT d.project_id INTO row_project FROM diary_entries d WHERE d.id = OLD.entry_id;
    ELSE
      SELECT d.project_id INTO row_project FROM diary_entries d WHERE d.id = NEW.entry_id;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    row_project := OLD.project_id;
  ELSE
    row_project := NEW.project_id;
  END IF;
  IF TG_TABLE_NAME = 'purchase_orders' THEN
    IF TG_OP = 'UPDATE' THEN
      IF (to_jsonb(NEW) - 'pdf_file_id' - 'updated_at') = (to_jsonb(OLD) - 'pdf_file_id' - 'updated_at') THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  SELECT p.archived_at IS NOT NULL OR e.status = 'archived' INTO frozen
    FROM projects p
    JOIN entities e ON e.organization_id = p.organization_id AND e.id = p.entity_id
    WHERE p.id = row_project;
  IF frozen THEN
    RAISE EXCEPTION 'the project or its company is archived'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_children_writable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON material_requests
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON material_request_lines
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON purchase_orders
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_lines
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
-- 0035's rule, extended: a PO line in bags beside a material priced per tonne would be wrong, so a
-- material's unit is fixed once a rate, BoQ item or PO line points at it (case aside).
CREATE OR REPLACE FUNCTION materials_unit_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF lower(NEW.unit) <> lower(OLD.unit)
    AND (EXISTS (SELECT 1 FROM material_rates r
          WHERE r.organization_id = OLD.organization_id AND r.material_id = OLD.id)
      OR EXISTS (SELECT 1 FROM boq_items b
          WHERE b.organization_id = OLD.organization_id AND b.material_id = OLD.id)
      OR EXISTS (SELECT 1 FROM purchase_order_lines l
          WHERE l.organization_id = OLD.organization_id AND l.material_id = OLD.id))
  THEN
    RAISE EXCEPTION 'a material''s unit is fixed once it has rates, BoQ items or PO lines'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'materials_unit_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too (0029's function).
CREATE TRIGGER material_requests_no_truncate
  BEFORE TRUNCATE ON material_requests
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER material_request_lines_no_truncate
  BEFORE TRUNCATE ON material_request_lines
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER purchase_orders_no_truncate
  BEFORE TRUNCATE ON purchase_orders
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_no_truncate
  BEFORE TRUNCATE ON purchase_order_lines
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
-- Idempotent: Finance's Approve in Projects (plan §6), so the default PO rules' step 1 names a
-- role that can approve. Built-in roles are never edited by customers, so this matches
-- DEFAULT_ROLES (Finance: projects viewApprove). Finance already requires two-step. As in 0024
-- part (b): the audit event reads role_permissions as before this statement, by "System".
WITH added AS (
  INSERT INTO role_permissions (organization_id, role_id, module, action)
  SELECT r.organization_id, r.id, 'projects', 'approve'
  FROM roles r
  WHERE r.key = 'finance' AND r.is_system
  ON CONFLICT (role_id, module, action) DO NOTHING
  RETURNING role_id
),
bumped AS (
  UPDATE roles r SET version = r.version + 1, updated_at = now()
  WHERE r.id IN (SELECT role_id FROM added)
  RETURNING r.id, r.organization_id, r.name, r.version
),
was AS (
  SELECT b.id, coalesce((
    SELECT jsonb_agg(rp.action ORDER BY array_position(
      ARRAY['view', 'create', 'edit', 'delete', 'export', 'approve'], rp.action::text))
    FROM role_permissions rp
    WHERE rp.role_id = b.id AND rp.module = 'projects'
  ), '[]'::jsonb) AS actions
  FROM bumped b
)
INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
  target_id, target_label, before, after, metadata)
SELECT b.organization_id, NULL, 'System', 'role.updated', 'role', b.id, b.name,
  jsonb_build_object('permissions', jsonb_build_object('projects', w.actions)),
  jsonb_build_object('permissions', jsonb_build_object('projects', w.actions || '["approve"]'::jsonb)),
  jsonb_build_object(
    'version', b.version,
    'changes', jsonb_build_array(jsonb_build_object(
      'module', 'projects', 'added', jsonb_build_array('approve'), 'removed', '[]'::jsonb)),
    'migration', '0043_purchasing_guards')
FROM bumped b JOIN was w ON w.id = b.id;
--> statement-breakpoint
-- Idempotent: the default PO rules (plan §7), for every organization with an active owner and
-- no rule for the action yet, all companies:
--   projects.po.approve  over ₦5,000,000: step 1 Finance
--   projects.po.approve  over ₦20,000,000: step 1 Finance, step 2 Owner
-- New organizations get them at sign-up (seedDefaultRules reads the same catalog values). One
-- statement, as in 0024: the CTEs are materialised once (uuidv7() is volatile) and the foreign
-- keys are checked at its end. The rules name the first owner as their creator; the audit events
-- say System made them (security L1).
WITH owners AS MATERIALIZED (
  SELECT o.id AS organization_id, owner.member_id AS owner_member_id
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'projects.po.approve'
  )
),
defaults AS MATERIALIZED (
  SELECT ow.organization_id, ow.owner_member_id, d.min_amount, d.when_words, d.approved_by,
    d.role_keys, uuidv7() AS rule_id
  FROM owners ow
  CROSS JOIN (VALUES
    -- One built-in role per step, in step order.
    (5000000.00::numeric(14, 2), 'Over ₦5,000,000', 'Finance', ARRAY['finance']),
    (20000000.00::numeric(14, 2), 'Over ₦20,000,000', 'Finance → Owner', ARRAY['finance', 'owner'])
  ) AS d(min_amount, when_words, approved_by, role_keys)
),
steps AS MATERIALIZED (
  SELECT d.organization_id, d.rule_id, s.position::int AS position,
    d.role_keys[s.position] AS role_key, uuidv7() AS step_id
  FROM defaults d
  CROSS JOIN LATERAL generate_subscripts(d.role_keys, 1) AS s(position)
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'projects.po.approve', min_amount, true, owner_member_id
  FROM defaults
),
new_steps AS (
  INSERT INTO approval_rule_steps (id, organization_id, rule_id, position)
  SELECT step_id, organization_id, rule_id, position FROM steps
),
-- The words approval_rule.created keeps (the service's ruleWords).
audited AS (
  INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
    target_id, target_label, after, metadata)
  SELECT organization_id, NULL, 'System', 'approval_rule.created', 'approval_rule', rule_id,
    'Approve a purchase order',
    jsonb_build_object(
      'action', 'Approve a purchase order',
      'when', when_words,
      'approvedBy', approved_by,
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'projects.po.approve',
      'version', 1,
      'migration', '0043_purchasing_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT st.organization_id, st.step_id, r.id
FROM steps st
JOIN roles r ON r.organization_id = st.organization_id AND r.key = st.role_key AND r.is_system;
