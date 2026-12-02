-- Budget controls (Projects & site slice 4 PR 1, plan §4, decision 0038). The app connects as the
-- table owner, so triggers, not grants, keep these. Each raises check_violation naming itself in
-- CONSTRAINT (isGuardViolation tells them apart), and every function pins its search_path, as
-- 0035's do. 0038 added the enum value 'waiting' to import_status in this same transaction, so
-- every statement here compares statuses as text (Postgres refuses a new enum value used in the
-- transaction that added it).

-- Idempotent backfill: one v1 per project whose original budget is already kept, from the phases'
-- originals, when and by whom it was kept, and its trigger from the projects.budget.baselined
-- audit event (kept_by_person when it can't be read); then the project points at it. Projects
-- with a version already are skipped, so running it again changes nothing.
WITH kept AS MATERIALIZED (
  SELECT p.organization_id, p.id AS project_id, p.budget_baselined_at AS kept_at,
    p.budget_baselined_by_user_id AS kept_by, uuidv7() AS baseline_id,
    coalesce((
      SELECT e.metadata->>'trigger' FROM audit_events e
      WHERE e.organization_id = p.organization_id AND e.target_type = 'project'
        AND e.target_id = p.id AND e.action = 'projects.budget.baselined'
        AND e.metadata->>'trigger' IN ('construction_started', 'kept_by_person')
      ORDER BY e.created_at, e.id
      LIMIT 1
    ), 'kept_by_person') AS trigger
  FROM projects p
  WHERE p.budget_baselined_at IS NOT NULL AND p.budget_baseline_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM budget_baselines b WHERE b.project_id = p.id)
),
inserted AS (
  INSERT INTO budget_baselines (id, organization_id, project_id, version, trigger, total, phases,
    kept_by_user_id, created_at, updated_at)
  SELECT k.baseline_id, k.organization_id, k.project_id, 1, k.trigger::baseline_trigger,
    coalesce((
      SELECT sum(coalesce(ph.original_budget, 0)) FROM project_phases ph
      WHERE ph.organization_id = k.organization_id AND ph.project_id = k.project_id
    ), 0)::numeric(14, 2),
    coalesce((
      SELECT jsonb_agg(jsonb_build_object(
          'phaseId', ph.id,
          'phase', ph.phase::text,
          'budget', coalesce(ph.original_budget, 0)::numeric(14, 2)::text)
        ORDER BY ph.phase)
      FROM project_phases ph
      WHERE ph.organization_id = k.organization_id AND ph.project_id = k.project_id
    ), '[]'::jsonb),
    k.kept_by, k.kept_at, k.kept_at
  FROM kept k
  RETURNING id, organization_id, project_id
)
UPDATE projects p SET budget_baseline_id = i.id
FROM inserted i
WHERE p.organization_id = i.organization_id AND p.id = i.project_id;
--> statement-breakpoint
-- Versions of the original budget are history: never changed or deleted.
CREATE FUNCTION budget_baselines_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'a version of the original budget is kept as it was'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'budget_baselines_append_only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER budget_baselines_append_only
  BEFORE UPDATE OR DELETE ON budget_baselines
  FOR EACH ROW EXECUTE FUNCTION budget_baselines_append_only();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too (0029's function).
CREATE TRIGGER budget_baselines_no_truncate
  BEFORE TRUNCATE ON budget_baselines
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
-- Nothing is added under an archived project or company (0029's function), after the backfill
-- above, which keeps the history of archived projects too.
CREATE TRIGGER project_children_writable
  BEFORE INSERT ON budget_baselines
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
-- The project's current version moves only forward: set once, then only to a later version (the
-- foreign key keeps it to the project's own), never back or cleared.
CREATE FUNCTION projects_budget_baseline_forward() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.budget_baseline_id IS DISTINCT FROM OLD.budget_baseline_id
    AND (NEW.budget_baseline_id IS NULL
      OR (OLD.budget_baseline_id IS NOT NULL
        AND (SELECT b.version FROM budget_baselines b WHERE b.id = NEW.budget_baseline_id)
          <= (SELECT b.version FROM budget_baselines b WHERE b.id = OLD.budget_baseline_id)))
  THEN
    RAISE EXCEPTION 'a project''s original budget moves only to a later version'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'projects_budget_baseline_forward';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER projects_budget_baseline_forward
  BEFORE UPDATE OF budget_baseline_id ON projects
  FOR EACH ROW EXECUTE FUNCTION projects_budget_baseline_forward();
--> statement-breakpoint
-- 0035's rule, extended (decision 0038): a phase's original budget goes from null to a value once,
-- or is rewritten only in the transaction that inserts the superseding version, and only to what
-- that version records for the phase. created_at defaults to now(), the transaction's start, so
-- a version from any earlier transaction never matches.
CREATE OR REPLACE FUNCTION phase_original_budget_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.original_budget IS NOT NULL
    AND NEW.original_budget IS DISTINCT FROM OLD.original_budget
    AND NOT EXISTS (
      SELECT 1 FROM budget_baselines b
      CROSS JOIN LATERAL jsonb_array_elements(b.phases) AS kept(phase)
      WHERE b.organization_id = NEW.organization_id AND b.project_id = NEW.project_id
        AND b.trigger::text = 'superseded' AND b.created_at = now()
        AND kept.phase->>'phaseId' = NEW.id::text
        AND (kept.phase->>'budget')::numeric = NEW.original_budget)
  THEN
    RAISE EXCEPTION 'a phase''s original budget changes only when an owner supersedes it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'phase_original_budget_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- 0037's rule, extended (decision 0038): a job moves only staged → imported | discarded | waiting,
-- waiting → imported (approved) | staged (rejected, expired or cancelled), and imported → undone.
-- Its approval request is set only on staged → waiting, cleared only on waiting → staged, and
-- otherwise never changes; the last one that ended is kept on waiting → staged. What it was never changes, and each step's who and when is written once.
CREATE OR REPLACE FUNCTION import_jobs_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was text := OLD.status::text;
  now_is text := NEW.status::text;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.file_name IS DISTINCT FROM OLD.file_name
    OR NEW.file_bytes IS DISTINCT FROM OLD.file_bytes
    OR NEW.file_sha256 IS DISTINCT FROM OLD.file_sha256
    OR NEW.sheet_name IS DISTINCT FROM OLD.sheet_name
    OR NEW.header_row IS DISTINCT FROM OLD.header_row
    OR NEW.mapping IS DISTINCT FROM OLD.mapping
    OR NEW.row_count IS DISTINCT FROM OLD.row_count
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'an import keeps its kind, project, file and mapping'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_flow';
  END IF;
  IF now_is IS DISTINCT FROM was
    AND NOT ((was = 'staged' AND now_is IN ('imported', 'discarded', 'waiting'))
      OR (was = 'waiting' AND now_is IN ('imported', 'staged'))
      OR (was = 'imported' AND now_is = 'undone'))
  THEN
    RAISE EXCEPTION 'an import moves only staged → imported, discarded or waiting, waiting → imported or staged, and imported → undone'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_flow';
  END IF;
  IF NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id
    AND NOT ((was = 'staged' AND now_is = 'waiting' AND OLD.approval_request_id IS NULL)
      OR (was = 'waiting' AND now_is = 'staged' AND NEW.approval_request_id IS NULL))
  THEN
    RAISE EXCEPTION 'an import''s approval request is set when it starts waiting and cleared only when it is staged again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_flow';
  END IF;
  -- The request that last ended without running is kept only as the job is staged again (it is
  -- the one it waited on), and cleared only as it is sent again.
  IF NEW.last_approval_request_id IS DISTINCT FROM OLD.last_approval_request_id
    AND NOT ((was = 'waiting' AND now_is = 'staged'
        AND NEW.last_approval_request_id = OLD.approval_request_id)
      OR (was = 'staged' AND now_is = 'waiting' AND NEW.last_approval_request_id IS NULL))
  THEN
    RAISE EXCEPTION 'an import''s last approval request is kept when it is staged again and cleared only when it is sent again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_flow';
  END IF;
  IF (OLD.imported_at IS NOT NULL
      AND (NEW.imported_at IS DISTINCT FROM OLD.imported_at
        OR NEW.imported_by_user_id IS DISTINCT FROM OLD.imported_by_user_id
        OR NEW.undo_until IS DISTINCT FROM OLD.undo_until
        OR NEW.summary IS DISTINCT FROM OLD.summary))
    OR (OLD.undone_at IS NOT NULL
      AND (NEW.undone_at IS DISTINCT FROM OLD.undone_at
        OR NEW.undone_by_user_id IS DISTINCT FROM OLD.undone_by_user_id))
    OR (OLD.discarded_at IS NOT NULL AND NEW.discarded_at IS DISTINCT FROM OLD.discarded_at)
  THEN
    RAISE EXCEPTION 'an import''s steps are written once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- 0037's rule, extended: items join an import only while it is being imported, staged or (once
-- approved, in the approving transaction) waiting, never one already imported or undone.
CREATE OR REPLACE FUNCTION boq_items_import_staged() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.import_job_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM import_jobs j
    WHERE j.id = NEW.import_job_id AND j.status::text IN ('staged', 'waiting'))
  THEN
    RAISE EXCEPTION 'items join an import only while it is being imported'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'boq_items_import_staged';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Idempotent: the default rule for changing the BoQ after the original budget is kept (question 2), for every
-- organization with an active owner and no rule for the action yet:
--   projects.boq.change  any amount, step 1: Owner or Admin
-- New organizations get it at sign-up (seedDefaultRules reads the same catalog values). One
-- statement, as in 0024: the CTEs are materialised once (uuidv7() is volatile) and the foreign
-- keys are checked at its end. The rule names the first owner as its creator; the audit event
-- says System made it (security L1).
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'projects.boq.change'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'projects.boq.change', NULL, true, owner_member_id FROM defaults
),
new_steps AS (
  INSERT INTO approval_rule_steps (id, organization_id, rule_id, position)
  SELECT step_id, organization_id, rule_id, 1 FROM defaults
),
-- The words approval_rule.created keeps (the service's ruleWords): built-in role names are
-- fixed, and "Approved by" lists a step's roles in system order, as loadRules reads them.
audited AS (
  INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
    target_id, target_label, after, metadata)
  SELECT organization_id, NULL, 'System', 'approval_rule.created', 'approval_rule', rule_id,
    'Change the BoQ after the original budget is kept',
    jsonb_build_object(
      'action', 'Change the BoQ after the original budget is kept',
      'when', 'Any amount',
      'approvedBy', 'Owner or Admin',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'projects.boq.change',
      'version', 1,
      'migration', '0039_budget_controls_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key IN ('owner', 'admin')
  AND r.is_system;
--> statement-breakpoint
-- A request's project stays in its organization (decision 0012). Declared here rather than in
-- the Drizzle schema: importing projects into approvals.ts closes an import cycle.
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_project_fk"
  FOREIGN KEY ("organization_id", "project_id") REFERENCES "public"."projects"("organization_id", "id")
  ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- 0037's rule, extended (security L7): an item also keeps the add that made it, so a retried add
-- always finds it.
CREATE OR REPLACE FUNCTION boq_items_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.import_job_id IS DISTINCT FROM OLD.import_job_id
    OR NEW.change_id IS DISTINCT FROM OLD.change_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a BoQ item stays with its project and import, and keeps who added it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'boq_items_fixed';
  END IF;
  RETURN NEW;
END;
$$;
