-- Projects & site guards (plan §3). The app connects as the table owner, so triggers, not grants,
-- keep these. Each raises check_violation naming itself in CONSTRAINT (isGuardViolation tells
-- them apart). The services check every rule first, under the project's lock, so a hit means a
-- write that skipped them: it fails as a server error rather than changing history.

-- Projects are master data: archived, never deleted (non-negotiable 7); who made one and when,
-- and its organization, never change.
CREATE FUNCTION projects_never_deleted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
  THEN
    RAISE EXCEPTION 'a project cannot be deleted or moved; archive it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'projects_never_deleted';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER projects_never_deleted
  BEFORE UPDATE OR DELETE ON projects
  FOR EACH ROW EXECUTE FUNCTION projects_never_deleted();
--> statement-breakpoint
-- An archived project, or a project of an archived company, is read-only: nothing under it is
-- added, changed or removed (it backs up the service's assertWritable). Restore runs on the
-- project row itself, so it isn't blocked.
CREATE FUNCTION project_children_writable() RETURNS trigger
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
  ELSIF TG_OP = 'DELETE' THEN
    row_project := OLD.project_id;
  ELSE
    row_project := NEW.project_id;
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
  BEFORE INSERT OR UPDATE OR DELETE ON project_parcels
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON project_areas
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON project_phases
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON project_milestones
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON milestone_evidence
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
-- A child stays with its parent: organization, project, phase, milestone and file never change.
-- (Evidence can't change at all: milestone_evidence_append_only.)
CREATE FUNCTION project_children_fixed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
  THEN
    RAISE EXCEPTION 'a project''s record stays with its project'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_children_fixed';
  END IF;
  -- Nested: only project_phases has `phase` (see project_children_writable).
  IF TG_TABLE_NAME = 'project_phases' THEN
    IF NEW.phase IS DISTINCT FROM OLD.phase THEN
      RAISE EXCEPTION 'a phase keeps its place in the catalog'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'project_children_fixed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_children_fixed
  BEFORE UPDATE ON project_parcels
  FOR EACH ROW EXECUTE FUNCTION project_children_fixed();
--> statement-breakpoint
CREATE TRIGGER project_children_fixed
  BEFORE UPDATE ON project_areas
  FOR EACH ROW EXECUTE FUNCTION project_children_fixed();
--> statement-breakpoint
CREATE TRIGGER project_children_fixed
  BEFORE UPDATE ON project_phases
  FOR EACH ROW EXECUTE FUNCTION project_children_fixed();
--> statement-breakpoint
CREATE TRIGGER project_children_fixed
  BEFORE UPDATE ON project_milestones
  FOR EACH ROW EXECUTE FUNCTION project_children_fixed();
--> statement-breakpoint
-- Archived parcels can't be linked (spec question 6).
CREATE FUNCTION project_parcels_parcel_active() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM parcels p
    WHERE p.organization_id = NEW.organization_id AND p.id = NEW.parcel_id
      AND p.archived_at IS NOT NULL)
  THEN
    RAISE EXCEPTION 'an archived parcel cannot be linked to a project'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_parcels_parcel_active';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_parcels_parcel_active
  BEFORE INSERT ON project_parcels
  FOR EACH ROW EXECUTE FUNCTION project_parcels_parcel_active();
--> statement-breakpoint
-- Edit phases removes only a phase at 0% (milestones are refused by their foreign key).
CREATE FUNCTION project_phases_remove_unstarted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.percent_complete > 0 THEN
    RAISE EXCEPTION 'a phase that has started cannot be removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_phases_remove_unstarted';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_phases_remove_unstarted
  BEFORE DELETE ON project_phases
  FOR EACH ROW EXECUTE FUNCTION project_phases_remove_unstarted();
--> statement-breakpoint
-- Areas are archived, never deleted: the diary (slice 2) and Sales' blocks point at them.
CREATE FUNCTION project_areas_never_deleted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'an area cannot be deleted; archive it'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'project_areas_never_deleted';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_areas_never_deleted
  BEFORE DELETE ON project_areas
  FOR EACH ROW EXECUTE FUNCTION project_areas_never_deleted();
--> statement-breakpoint
-- A milestone marked done is in the project's history.
CREATE FUNCTION project_milestones_done_kept() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.done_on IS NOT NULL THEN
    RAISE EXCEPTION 'a milestone that is done cannot be removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_milestones_done_kept';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_milestones_done_kept
  BEFORE DELETE ON project_milestones
  FOR EACH ROW EXECUTE FUNCTION project_milestones_done_kept();
--> statement-breakpoint
-- Evidence is append-only: a wrong file is hidden with a reason later (follow-up), never edited.
CREATE FUNCTION milestone_evidence_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'milestone evidence cannot be changed or removed'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'milestone_evidence_append_only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER milestone_evidence_append_only
  BEFORE UPDATE OR DELETE ON milestone_evidence
  FOR EACH ROW EXECUTE FUNCTION milestone_evidence_append_only();
--> statement-breakpoint
-- Evidence holds files of its own purpose only. ::text: the value is added in 0027, in the same
-- migration transaction.
CREATE FUNCTION milestone_evidence_purpose() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM files f
    WHERE f.organization_id = NEW.organization_id AND f.id = NEW.file_id
      AND f.purpose::text = 'milestone_evidence')
  THEN
    RAISE EXCEPTION 'milestone evidence must be a milestone evidence upload'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'milestone_evidence_purpose';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER milestone_evidence_purpose
  BEFORE INSERT ON milestone_evidence
  FOR EACH ROW EXECUTE FUNCTION milestone_evidence_purpose();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it on every project table.
CREATE FUNCTION projects_no_truncate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'project history cannot be truncated'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'projects_no_truncate';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER projects_no_truncate
  BEFORE TRUNCATE ON projects
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER project_parcels_no_truncate
  BEFORE TRUNCATE ON project_parcels
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER project_areas_no_truncate
  BEFORE TRUNCATE ON project_areas
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER project_phases_no_truncate
  BEFORE TRUNCATE ON project_phases
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER project_milestones_no_truncate
  BEFORE TRUNCATE ON project_milestones
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER milestone_evidence_no_truncate
  BEFORE TRUNCATE ON milestone_evidence
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
