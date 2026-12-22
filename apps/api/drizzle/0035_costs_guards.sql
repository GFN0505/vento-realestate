-- Material rates, BoQ and budget guards (Projects & site slice 3, plan §4, decision 0034). The
-- app connects as the table owner, so triggers, not grants, keep these. Each raises
-- check_violation naming itself in CONSTRAINT (isGuardViolation tells them apart). The services
-- check every rule first, under the project's lock, so a hit means a write that skipped them.
-- Every function pins its search_path (an owner-run trigger never resolves names a session
-- chose); the older migrations' functions get the same in a follow-up.

-- A phase's budget is the sum of its BoQ items' amounts. The service writes it in the same
-- transaction as every item change; a deferred check confirms it at commit, so a write that
-- skipped the refresh (or a raw insert) can't commit a budget that disagrees.
--
-- Each phase is summed once per transaction, not once per row: an import of 5,000 items into one
-- phase would otherwise sum that phase 5,000 times. A transaction-local marker (set_config with
-- is_local) records "verified"; an immediate trigger clears it whenever an item or the phase's
-- budget is written, so SET CONSTRAINTS … IMMEDIATE followed by more writes is checked again.
CREATE FUNCTION phase_budget_marker(p_phase uuid) RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT 'vento_budget.p' || replace(p_phase::text, '-', '') $$;
--> statement-breakpoint
CREATE FUNCTION phase_budget_check(p_phase uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  marker text := phase_budget_marker(p_phase);
  ph record;
  summed numeric;
BEGIN
  IF current_setting(marker, true) = 'verified' THEN
    RETURN;
  END IF;
  SELECT p.budget, p.organization_id, p.project_id INTO ph FROM project_phases p WHERE p.id = p_phase;
  -- A phase removed in the same transaction has nothing left to disagree with.
  IF NOT FOUND THEN
    RETURN;
  END IF;
  -- The full key, so the sum reads boq_items_phase_order_idx rather than the whole table.
  SELECT coalesce(sum(b.amount), 0) INTO summed FROM boq_items b
    WHERE b.organization_id = ph.organization_id AND b.project_id = ph.project_id
      AND b.phase_id = p_phase;
  IF ph.budget <> summed THEN
    RAISE EXCEPTION 'a phase budget must equal the sum of its BoQ items (% <> %)', ph.budget, summed
      USING ERRCODE = 'check_violation', CONSTRAINT = 'phase_budget_matches';
  END IF;
  PERFORM set_config(marker, 'verified', true);
END;
$$;
--> statement-breakpoint
-- The phases a row touches (an item moved between phases touches both), for both triggers below.
CREATE FUNCTION phase_budget_matches() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Nested IFs: PL/pgSQL plans an expression when it first runs, so a branch that names a
  -- column only one of these tables has is planned only for that table.
  IF TG_TABLE_NAME = 'project_phases' THEN
    PERFORM phase_budget_check(NEW.id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM phase_budget_check(OLD.phase_id);
  ELSE
    PERFORM phase_budget_check(NEW.phase_id);
    IF TG_OP = 'UPDATE' THEN
      IF OLD.phase_id IS DISTINCT FROM NEW.phase_id THEN
        PERFORM phase_budget_check(OLD.phase_id);
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
-- Immediate: a write to a phase's items or budget makes its verified marker stale.
CREATE FUNCTION phase_budget_unverified() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  phases uuid[];
  p uuid;
BEGIN
  IF TG_TABLE_NAME = 'project_phases' THEN
    phases := ARRAY[NEW.id];
  ELSIF TG_OP = 'DELETE' THEN
    phases := ARRAY[OLD.phase_id];
  ELSIF TG_OP = 'UPDATE' THEN
    phases := ARRAY[NEW.phase_id, OLD.phase_id];
  ELSE
    phases := ARRAY[NEW.phase_id];
  END IF;
  FOREACH p IN ARRAY phases LOOP
    IF current_setting(phase_budget_marker(p), true) = 'verified' THEN
      PERFORM set_config(phase_budget_marker(p), '', true);
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER phase_budget_matches
  AFTER INSERT OR UPDATE OR DELETE ON boq_items
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION phase_budget_matches();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER phase_budget_matches
  AFTER INSERT OR UPDATE OF budget ON project_phases
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION phase_budget_matches();
--> statement-breakpoint
CREATE TRIGGER phase_budget_unverified
  AFTER INSERT OR UPDATE OR DELETE ON boq_items
  FOR EACH ROW EXECUTE FUNCTION phase_budget_unverified();
--> statement-breakpoint
CREATE TRIGGER phase_budget_unverified
  AFTER INSERT OR UPDATE OF budget ON project_phases
  FOR EACH ROW EXECUTE FUNCTION phase_budget_unverified();
--> statement-breakpoint
-- The original budget is kept once (decision 0034): null → a value, then never changed.
CREATE FUNCTION phase_original_budget_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.original_budget IS NOT NULL
    AND NEW.original_budget IS DISTINCT FROM OLD.original_budget
  THEN
    RAISE EXCEPTION 'a phase''s original budget never changes once kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'phase_original_budget_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER phase_original_budget_fixed
  BEFORE UPDATE ON project_phases
  FOR EACH ROW EXECUTE FUNCTION phase_original_budget_fixed();
--> statement-breakpoint
-- 0029's rule, extended: Edit phases removes only a phase at 0% that has no original budget
-- above 0 (items are refused by their foreign key, milestones by theirs).
CREATE OR REPLACE FUNCTION project_phases_remove_unstarted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.percent_complete > 0 THEN
    RAISE EXCEPTION 'a phase that has started cannot be removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_phases_remove_unstarted';
  END IF;
  IF coalesce(OLD.original_budget, 0) > 0 THEN
    RAISE EXCEPTION 'a phase with an original budget cannot be removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_phases_remove_unstarted';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
-- The project's baseline (when and who) is written once, with the phases' originals.
CREATE FUNCTION projects_budget_baseline_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.budget_baselined_at IS NOT NULL
    AND (NEW.budget_baselined_at IS DISTINCT FROM OLD.budget_baselined_at
      OR NEW.budget_baselined_by_user_id IS DISTINCT FROM OLD.budget_baselined_by_user_id)
  THEN
    RAISE EXCEPTION 'a project''s original budget is kept once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'projects_budget_baseline_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER projects_budget_baseline_fixed
  BEFORE UPDATE OF budget_baselined_at, budget_baselined_by_user_id ON projects
  FOR EACH ROW EXECUTE FUNCTION projects_budget_baseline_fixed();
--> statement-breakpoint
-- Rates are append-only: a wrong one is withdrawn (or restored), so only the withdrawal columns
-- (and updated_at) ever change, and nothing is deleted.
CREATE FUNCTION material_rates_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.material_id IS DISTINCT FROM OLD.material_id
    OR NEW.rate IS DISTINCT FROM OLD.rate
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.rate_on IS DISTINCT FROM OLD.rate_on
    OR NEW.source IS DISTINCT FROM OLD.source
    OR NEW.supplier_name IS DISTINCT FROM OLD.supplier_name
    OR NEW.note IS DISTINCT FROM OLD.note
    OR NEW.entered_by_user_id IS DISTINCT FROM OLD.entered_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a material rate is kept as entered: withdraw it instead'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'material_rates_append_only';
  END IF;
  -- Withdrawal moves only null → set (withdraw) or set → null (restore): while withdrawn, who,
  -- when and why aren't rewritten.
  IF OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS NOT NULL
    AND (NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at
      OR NEW.withdrawn_by_user_id IS DISTINCT FROM OLD.withdrawn_by_user_id
      OR NEW.withdrawn_reason IS DISTINCT FROM OLD.withdrawn_reason)
  THEN
    RAISE EXCEPTION 'a withdrawn rate keeps its withdrawal: restore it first'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'material_rates_append_only';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER material_rates_append_only
  BEFORE UPDATE OR DELETE ON material_rates
  FOR EACH ROW EXECUTE FUNCTION material_rates_append_only();
--> statement-breakpoint
-- Materials are master data: archived, never deleted, and never moved to another organization.
CREATE FUNCTION materials_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a material cannot be deleted or moved; archive it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'materials_never_deleted';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER materials_never_deleted
  BEFORE UPDATE OR DELETE ON materials
  FOR EACH ROW EXECUTE FUNCTION materials_never_deleted();
--> statement-breakpoint
-- A rate per bag compared with an item in tonnes would be wrong (question 11): once a rate or a
-- BoQ item points at a material, its unit stays (case aside).
CREATE FUNCTION materials_unit_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF lower(NEW.unit) <> lower(OLD.unit)
    AND (EXISTS (SELECT 1 FROM material_rates r
          WHERE r.organization_id = OLD.organization_id AND r.material_id = OLD.id)
      OR EXISTS (SELECT 1 FROM boq_items b
          WHERE b.organization_id = OLD.organization_id AND b.material_id = OLD.id))
  THEN
    RAISE EXCEPTION 'a material''s unit is fixed once it has rates or BoQ items'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'materials_unit_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER materials_unit_fixed
  BEFORE UPDATE OF unit ON materials
  FOR EACH ROW EXECUTE FUNCTION materials_unit_fixed();
--> statement-breakpoint
-- An item linked to a material is in the material's unit.
CREATE FUNCTION boq_items_same_unit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.material_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM materials m
    WHERE m.organization_id = NEW.organization_id AND m.id = NEW.material_id
      AND lower(m.unit) = lower(NEW.unit))
  THEN
    RAISE EXCEPTION 'a BoQ item and its material must share a unit'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'boq_items_same_unit';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER boq_items_same_unit
  BEFORE INSERT OR UPDATE ON boq_items
  FOR EACH ROW EXECUTE FUNCTION boq_items_same_unit();
--> statement-breakpoint
-- An item stays with its project, and who added it and when never change. (PR 2's import job id
-- joins this list in its own migration.)
CREATE FUNCTION boq_items_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a BoQ item stays with its project and keeps who added it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'boq_items_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER boq_items_fixed
  BEFORE UPDATE ON boq_items
  FOR EACH ROW EXECUTE FUNCTION boq_items_fixed();
--> statement-breakpoint
-- 0029's rule (last replaced in 0033) covers the BoQ as it is: nothing under an archived project,
-- or a project of an archived company, is added, changed or removed. boq_items has project_id,
-- so the function's general branch reads it.
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON boq_items
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too (0029's function).
CREATE TRIGGER materials_no_truncate
  BEFORE TRUNCATE ON materials
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER material_rates_no_truncate
  BEFORE TRUNCATE ON material_rates
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER boq_items_no_truncate
  BEFORE TRUNCATE ON boq_items
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
