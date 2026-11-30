-- Project access limit guards (decision 0030, slice 2 plan §4). The app connects as the table
-- owner, so triggers, not grants, keep these. Each raises check_violation naming itself in
-- CONSTRAINT (isGuardViolation tells them apart). The services check first (archived projects
-- are `project_unavailable`), so a hit means a write that skipped them. Rows are removed only by
-- the access writers' delete-and-insert, as entity limits are.

-- An archived project can't be granted. A limit that already holds one keeps it (it reads
-- read-only), so only INSERT is checked.
CREATE FUNCTION project_limits_project_active() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM projects p
    WHERE p.organization_id = NEW.organization_id AND p.id = NEW.project_id
      AND p.archived_at IS NOT NULL)
  THEN
    RAISE EXCEPTION 'an archived project cannot be given as access'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_limits_project_active';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_limits_project_active
  BEFORE INSERT ON member_project_limits
  FOR EACH ROW EXECUTE FUNCTION project_limits_project_active();
--> statement-breakpoint
CREATE TRIGGER project_limits_project_active
  BEFORE INSERT ON invitation_project_limits
  FOR EACH ROW EXECUTE FUNCTION project_limits_project_active();
--> statement-breakpoint
-- A limit row stays with its member or invitation and its project: an update would move access
-- without the writers' checks or audit. Nested IFs: each table has only one of the two parents.
CREATE FUNCTION project_limits_fixed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a project limit cannot be moved; replace it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_limits_fixed';
  END IF;
  IF TG_TABLE_NAME = 'member_project_limits' THEN
    IF NEW.member_id IS DISTINCT FROM OLD.member_id THEN
      RAISE EXCEPTION 'a project limit cannot be moved; replace it'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'project_limits_fixed';
    END IF;
  ELSE
    IF NEW.invitation_id IS DISTINCT FROM OLD.invitation_id THEN
      RAISE EXCEPTION 'a project limit cannot be moved; replace it'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'project_limits_fixed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_limits_fixed
  BEFORE UPDATE ON member_project_limits
  FOR EACH ROW EXECUTE FUNCTION project_limits_fixed();
--> statement-breakpoint
CREATE TRIGGER project_limits_fixed
  BEFORE UPDATE ON invitation_project_limits
  FOR EACH ROW EXECUTE FUNCTION project_limits_fixed();
--> statement-breakpoint
-- TRUNCATE skips row triggers and would turn every project-limited member into "all companies".
CREATE FUNCTION project_limits_no_truncate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'project limits cannot be truncated'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'project_limits_no_truncate';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER member_project_limits_no_truncate
  BEFORE TRUNCATE ON member_project_limits
  FOR EACH STATEMENT EXECUTE FUNCTION project_limits_no_truncate();
--> statement-breakpoint
CREATE TRIGGER invitation_project_limits_no_truncate
  BEFORE TRUNCATE ON invitation_project_limits
  FOR EACH STATEMENT EXECUTE FUNCTION project_limits_no_truncate();
