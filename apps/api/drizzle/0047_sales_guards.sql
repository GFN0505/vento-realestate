-- Sales & CRM slice 1 (plan §3): units, unit types and price lists. The app connects as the table
-- owner, so triggers, not grants, keep these. Each raises check_violation naming itself in
-- CONSTRAINT (isGuardViolation tells them apart), and every function pins its search_path, as
-- 0043's do. 0046 added the new enums in this same transaction, so every statement here compares
-- statuses as text (Postgres refuses a new enum value used in the transaction that added it).

-- Nothing under an archived project, or a project of an archived company, is added, changed or
-- removed (it backs up assertWritable). A charge reaches its project through its list; a charge
-- whose list is being deleted (the cascade of deleting a draft) has none left and passes, as the
-- list's own delete was checked.
CREATE FUNCTION sales_children_writable() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  row_project uuid;
  frozen boolean;
BEGIN
  -- Nested IFs: PL/pgSQL plans an expression when it first runs, so a branch that names a
  -- column only some of these tables have is planned only for those tables.
  IF TG_TABLE_NAME = 'price_list_charges' THEN
    IF TG_OP = 'DELETE' THEN
      SELECT l.project_id INTO row_project FROM price_lists l WHERE l.id = OLD.price_list_id;
    ELSE
      SELECT l.project_id INTO row_project FROM price_lists l WHERE l.id = NEW.price_list_id;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    row_project := OLD.project_id;
  ELSE
    row_project := NEW.project_id;
  END IF;
  SELECT p.archived_at IS NOT NULL OR e.status::text = 'archived' INTO frozen
    FROM projects p
    JOIN entities e ON e.organization_id = p.organization_id AND e.id = p.entity_id
    WHERE p.id = row_project;
  IF frozen THEN
    RAISE EXCEPTION 'the project or its company is archived'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_children_writable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON unit_types
  FOR EACH ROW EXECUTE FUNCTION sales_children_writable();
--> statement-breakpoint
CREATE TRIGGER sales_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON units
  FOR EACH ROW EXECUTE FUNCTION sales_children_writable();
--> statement-breakpoint
CREATE TRIGGER sales_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON price_lists
  FOR EACH ROW EXECUTE FUNCTION sales_children_writable();
--> statement-breakpoint
CREATE TRIGGER sales_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON price_list_prices
  FOR EACH ROW EXECUTE FUNCTION sales_children_writable();
--> statement-breakpoint
CREATE TRIGGER sales_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON price_list_charges
  FOR EACH ROW EXECUTE FUNCTION sales_children_writable();
--> statement-breakpoint
-- A unit is archived, never deleted (one number, one history: question 5). A unit type goes only
-- while unused, which the foreign keys from units and prices enforce (ON DELETE RESTRICT).
CREATE FUNCTION units_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'a unit cannot be deleted; archive it'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'units_never_deleted';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER units_never_deleted
  BEFORE DELETE ON units
  FOR EACH ROW EXECUTE FUNCTION units_never_deleted();
--> statement-breakpoint
-- What a row belongs to never moves: its organization, project, list, type (on prices), author
-- and creation time.
CREATE FUNCTION sales_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  moved boolean := NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at;
BEGIN
  IF TG_TABLE_NAME IN ('unit_types', 'units', 'price_lists', 'price_list_prices') THEN
    moved := moved OR NEW.project_id IS DISTINCT FROM OLD.project_id;
  END IF;
  IF TG_TABLE_NAME IN ('unit_types', 'units', 'price_lists') THEN
    moved := moved OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id;
  END IF;
  IF TG_TABLE_NAME = 'price_list_prices' THEN
    moved := moved OR NEW.price_list_id IS DISTINCT FROM OLD.price_list_id
      OR NEW.unit_type_id IS DISTINCT FROM OLD.unit_type_id
      OR NEW.unit_id IS DISTINCT FROM OLD.unit_id;
  END IF;
  IF TG_TABLE_NAME = 'price_list_charges' THEN
    moved := moved OR NEW.price_list_id IS DISTINCT FROM OLD.price_list_id;
  END IF;
  IF moved THEN
    RAISE EXCEPTION 'a sales record keeps its organization, project, list and author'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_fixed BEFORE UPDATE ON unit_types
  FOR EACH ROW EXECUTE FUNCTION sales_fixed();
--> statement-breakpoint
CREATE TRIGGER sales_fixed BEFORE UPDATE ON units
  FOR EACH ROW EXECUTE FUNCTION sales_fixed();
--> statement-breakpoint
CREATE TRIGGER sales_fixed BEFORE UPDATE ON price_lists
  FOR EACH ROW EXECUTE FUNCTION sales_fixed();
--> statement-breakpoint
CREATE TRIGGER sales_fixed BEFORE UPDATE ON price_list_prices
  FOR EACH ROW EXECUTE FUNCTION sales_fixed();
--> statement-breakpoint
CREATE TRIGGER sales_fixed BEFORE UPDATE ON price_list_charges
  FOR EACH ROW EXECUTE FUNCTION sales_fixed();
--> statement-breakpoint
CREATE TRIGGER sales_fixed BEFORE UPDATE ON sales_settings
  FOR EACH ROW EXECUTE FUNCTION sales_fixed();
--> statement-breakpoint
-- Approved prices never change (decision 0040): an approved list is neither updated nor deleted,
-- and its prices and charges are neither added, changed nor removed. The one update allowed is
-- draft → approved, which may move the effective date forward to the approval day (question 3)
-- and changes nothing else the approver saw.
CREATE FUNCTION price_lists_approved_frozen() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  list_id uuid;
  list_status text;
BEGIN
  IF TG_TABLE_NAME = 'price_lists' THEN
    IF OLD.status::text = 'approved' THEN
      RAISE EXCEPTION 'approved prices don''t change'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_lists_approved_frozen';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.status::text = 'approved' AND (
      NEW.name IS DISTINCT FROM OLD.name
      OR NEW.note IS DISTINCT FROM OLD.note
      OR NEW.version IS DISTINCT FROM OLD.version
      OR NEW.effective_from < OLD.effective_from)
    THEN
      RAISE EXCEPTION 'approving a price list changes only its status and, forward, its date'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_lists_approved_frozen';
    END IF;
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    list_id := OLD.price_list_id;
  ELSE
    list_id := NEW.price_list_id;
  END IF;
  SELECT l.status::text INTO list_status FROM price_lists l WHERE l.id = list_id;
  IF list_status = 'approved' THEN
    RAISE EXCEPTION 'approved prices don''t change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_lists_approved_frozen';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER price_lists_approved_frozen
  BEFORE UPDATE OR DELETE ON price_lists
  FOR EACH ROW EXECUTE FUNCTION price_lists_approved_frozen();
--> statement-breakpoint
CREATE TRIGGER price_lists_approved_frozen
  BEFORE INSERT OR UPDATE OR DELETE ON price_list_prices
  FOR EACH ROW EXECUTE FUNCTION price_lists_approved_frozen();
--> statement-breakpoint
CREATE TRIGGER price_lists_approved_frozen
  BEFORE INSERT OR UPDATE OR DELETE ON price_list_charges
  FOR EACH ROW EXECUTE FUNCTION price_lists_approved_frozen();
--> statement-breakpoint
-- A list is born a draft, and approved only in the engine's execute (plan §6): with a rule, the
-- approving transaction's request for this list (its last step approved, still pending until the
-- engine finishes it, asked at the list's version); without one, no rule may cover the project's
-- company (company rules first, as matchRule reads them). A raw update can't make prices current.
CREATE FUNCTION price_lists_approved_by_engine() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  list_entity uuid;
  own_rules boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text <> 'draft' THEN
      RAISE EXCEPTION 'a price list starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_lists_approved_by_engine';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT (OLD.status::text = 'draft' AND NEW.status::text = 'approved') THEN
    RETURN NEW;
  END IF;
  IF NEW.approval_basis::text = 'rule' THEN
    IF NOT EXISTS (
      SELECT 1 FROM approval_requests r
      JOIN approval_decisions d ON d.organization_id = r.organization_id AND d.request_id = r.id
        AND d.position = r.step_count AND d.decision::text = 'approve'
      WHERE r.organization_id = NEW.organization_id AND r.id = NEW.approval_request_id
        AND r.action_key = 'sales.price_list.approve'
        AND r.subject_type = 'price_list' AND r.subject_id = NEW.id
        AND r.status::text = 'pending' AND r.current_step = r.step_count
        AND (r.payload->>'version')::int = OLD.version
    ) THEN
      RAISE EXCEPTION 'a price list is approved only by its approved request'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'price_lists_approved_by_engine';
    END IF;
    RETURN NEW;
  END IF;
  SELECT p.entity_id INTO list_entity FROM projects p
    WHERE p.organization_id = NEW.organization_id AND p.id = NEW.project_id;
  SELECT EXISTS (
    SELECT 1 FROM approval_rules r
    JOIN approval_rule_entities e ON e.organization_id = r.organization_id AND e.rule_id = r.id
    WHERE r.organization_id = NEW.organization_id AND r.action_key = 'sales.price_list.approve'
      AND NOT r.applies_to_all AND e.entity_id = list_entity
  ) INTO own_rules;
  IF EXISTS (
    SELECT 1 FROM approval_rules r
    WHERE r.organization_id = NEW.organization_id AND r.action_key = 'sales.price_list.approve'
      AND CASE WHEN own_rules THEN NOT r.applies_to_all AND EXISTS (
          SELECT 1 FROM approval_rule_entities e
          WHERE e.organization_id = r.organization_id AND e.rule_id = r.id
            AND e.entity_id = list_entity)
        ELSE r.applies_to_all END
  ) THEN
    RAISE EXCEPTION 'a rule covers this price list, so it needs its approval'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_lists_approved_by_engine';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER price_lists_approved_by_engine
  BEFORE INSERT OR UPDATE OF status ON price_lists
  FOR EACH ROW EXECUTE FUNCTION price_lists_approved_by_engine();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too.
CREATE FUNCTION sales_no_truncate() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'sales history cannot be truncated'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_no_truncate';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER unit_types_no_truncate BEFORE TRUNCATE ON unit_types
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
CREATE TRIGGER units_no_truncate BEFORE TRUNCATE ON units
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
CREATE TRIGGER price_lists_no_truncate BEFORE TRUNCATE ON price_lists
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
CREATE TRIGGER price_list_prices_no_truncate BEFORE TRUNCATE ON price_list_prices
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
CREATE TRIGGER price_list_charges_no_truncate BEFORE TRUNCATE ON price_list_charges
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
CREATE TRIGGER sales_settings_no_truncate BEFORE TRUNCATE ON sales_settings
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
-- Idempotent: the default rule *Change a price list* (plan §6), for every organization with an
-- active owner and no rule for the action yet: any amount, step 1 Finance, all companies.
-- Finance already has Approve in Sales (DEFAULT_ROLES: sales viewApprove), so no role change is
-- needed. New organizations get it at sign-up (seedDefaultRules reads the same catalog values).
-- One statement, as in 0043: the CTEs are materialised once (uuidv7() is volatile) and the
-- foreign keys are checked at its end. The rule names the first owner as its creator; the audit
-- event says System made it (security L1).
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'sales.price_list.approve'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'sales.price_list.approve', NULL, true, owner_member_id
  FROM defaults
),
new_steps AS (
  INSERT INTO approval_rule_steps (id, organization_id, rule_id, position)
  SELECT step_id, organization_id, rule_id, 1 FROM defaults
),
-- The words approval_rule.created keeps (the service's ruleWords).
audited AS (
  INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
    target_id, target_label, after, metadata)
  SELECT organization_id, NULL, 'System', 'approval_rule.created', 'approval_rule', rule_id,
    'Change a price list',
    jsonb_build_object(
      'action', 'Change a price list',
      'when', 'Any amount',
      'approvedBy', 'Finance',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'sales.price_list.approve',
      'version', 1,
      'migration', '0047_sales_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key = 'finance' AND r.is_system;
