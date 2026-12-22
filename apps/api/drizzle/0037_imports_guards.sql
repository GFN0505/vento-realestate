-- Import guards (Projects & site slice 3 PR 2, plan §4, decision 0033). The app connects as the
-- table owner, so triggers, not grants, keep these. Each raises check_violation naming itself in
-- CONSTRAINT (isGuardViolation tells them apart), and every function pins its search_path, as
-- 0035's do. The services check every rule first, under the project's and the job's locks.

-- A job moves only staged → imported | discarded and imported → undone. What it was (kind,
-- project, file, mapping, who made it) never changes, and each step's who and when is written
-- once.
CREATE FUNCTION import_jobs_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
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
  IF NEW.status IS DISTINCT FROM OLD.status
    AND NOT ((OLD.status = 'staged' AND NEW.status IN ('imported', 'discarded'))
      OR (OLD.status = 'imported' AND NEW.status = 'undone'))
  THEN
    RAISE EXCEPTION 'an import moves only staged → imported or discarded, and imported → undone'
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
CREATE TRIGGER import_jobs_flow
  BEFORE UPDATE ON import_jobs
  FOR EACH ROW EXECUTE FUNCTION import_jobs_flow();
--> statement-breakpoint
-- Imported and undone jobs are history; only a discarded one is deleted (the sweep, after 7
-- days), taking its rows with it.
CREATE FUNCTION import_jobs_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.status <> 'discarded' THEN
    RAISE EXCEPTION 'only a discarded import can be deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_never_deleted';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER import_jobs_never_deleted
  BEFORE DELETE ON import_jobs
  FOR EACH ROW EXECUTE FUNCTION import_jobs_never_deleted();
--> statement-breakpoint
-- Rows are written only while their job is staged, keep their job, number and the text received,
-- and are deleted only with a staged or discarded job (discard, the sweep, the cascade).
CREATE FUNCTION import_job_rows_staged_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  job_status text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.job_id IS DISTINCT FROM OLD.job_id
      OR NEW.row_number IS DISTINCT FROM OLD.row_number
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
      RAISE EXCEPTION 'an import row keeps its job and row number'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'import_job_rows_staged_only';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    SELECT j.status::text INTO job_status FROM import_jobs j WHERE j.id = OLD.job_id;
    -- The cascade from a deleted job no longer finds it.
    IF FOUND AND job_status NOT IN ('staged', 'discarded') THEN
      RAISE EXCEPTION 'an imported job keeps its rows'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'import_job_rows_staged_only';
    END IF;
    RETURN OLD;
  END IF;
  SELECT j.status::text INTO job_status FROM import_jobs j WHERE j.id = NEW.job_id;
  IF job_status IS DISTINCT FROM 'staged' THEN
    RAISE EXCEPTION 'import rows change only while the import is staged'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_job_rows_staged_only';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER import_job_rows_staged_only
  BEFORE INSERT OR UPDATE OR DELETE ON import_job_rows
  FOR EACH ROW EXECUTE FUNCTION import_job_rows_staged_only();
--> statement-breakpoint
-- 0035's rule, extended: an item also keeps the import that added it (Undo removes exactly those).
CREATE OR REPLACE FUNCTION boq_items_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.import_job_id IS DISTINCT FROM OLD.import_job_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a BoQ item stays with its project and import, and keeps who added it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'boq_items_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- An item is added by an import only while that import is being committed (staged, in the same
-- transaction that moves it to imported), never into one already imported or undone.
CREATE FUNCTION boq_items_import_staged() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.import_job_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM import_jobs j
    WHERE j.id = NEW.import_job_id AND j.status = 'staged')
  THEN
    RAISE EXCEPTION 'items join an import only while it is being imported'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'boq_items_import_staged';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER boq_items_import_staged
  BEFORE INSERT ON boq_items
  FOR EACH ROW EXECUTE FUNCTION boq_items_import_staged();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too (0029's function).
CREATE TRIGGER import_jobs_no_truncate
  BEFORE TRUNCATE ON import_jobs
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER import_job_rows_no_truncate
  BEFORE TRUNCATE ON import_job_rows
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
-- Undo's deadline is exactly 7 days (168 hours, so no calendar or time zone enters it) after the
-- import. A plain column the service writes, since a generated one can't add an interval to a
-- timestamptz (not immutable); this keeps it honest.
ALTER TABLE import_jobs ADD CONSTRAINT import_jobs_undo_until
  CHECK (undo_until IS NULL OR undo_until = imported_at + interval '168 hours');
