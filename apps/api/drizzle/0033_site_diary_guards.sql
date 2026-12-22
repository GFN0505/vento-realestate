-- Site diary guards (Projects & site slice 2, plan §4). The app connects as the table owner, so
-- triggers, not grants, keep these. Each raises check_violation naming itself in CONSTRAINT
-- (isGuardViolation tells them apart). The services check every rule first, under the project's
-- lock, so a hit means a write that skipped them. A diary is evidence in delay claims: entries
-- are archived, photos hidden and issues resolved, never deleted.

CREATE FUNCTION diary_never_deleted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the site diary is kept: archive an entry, hide a photo, resolve an issue'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'diary_never_deleted';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER diary_never_deleted
  BEFORE DELETE ON diary_entries
  FOR EACH ROW EXECUTE FUNCTION diary_never_deleted();
--> statement-breakpoint
CREATE TRIGGER diary_never_deleted
  BEFORE DELETE ON diary_photos
  FOR EACH ROW EXECUTE FUNCTION diary_never_deleted();
--> statement-breakpoint
CREATE TRIGGER diary_never_deleted
  BEFORE DELETE ON project_issues
  FOR EACH ROW EXECUTE FUNCTION diary_never_deleted();
--> statement-breakpoint
-- Who wrote an entry, where, on which phone id, and when it was saved and arrived never change.
CREATE FUNCTION diary_entries_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.client_id IS DISTINCT FROM OLD.client_id
    OR NEW.author_user_id IS DISTINCT FROM OLD.author_user_id
    OR NEW.saved_on_device_at IS DISTINCT FROM OLD.saved_on_device_at
    OR NEW.received_at IS DISTINCT FROM OLD.received_at
    OR NEW.queued IS DISTINCT FROM OLD.queued
    OR NEW.device_clock_adjusted IS DISTINCT FROM OLD.device_clock_adjusted
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a diary entry keeps its project, author, phone id and times'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'diary_entries_immutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER diary_entries_immutable
  BEFORE UPDATE ON diary_entries
  FOR EACH ROW EXECUTE FUNCTION diary_entries_immutable();
--> statement-breakpoint
-- The author's 24 hours (plan §2): content changes only until 24 hours after the entry reached
-- Vento. Archive and restore may happen at any time (with Projects delete, in the service).
CREATE FUNCTION diary_entries_content_window() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.area_id IS DISTINCT FROM OLD.area_id
    OR NEW.entry_on IS DISTINCT FROM OLD.entry_on
    OR NEW.work_done IS DISTINCT FROM OLD.work_done
    OR NEW.phrase_keys IS DISTINCT FROM OLD.phrase_keys
    OR NEW.workers IS DISTINCT FROM OLD.workers
    OR NEW.delay_reason IS DISTINCT FROM OLD.delay_reason
    OR NEW.minutes_lost IS DISTINCT FROM OLD.minutes_lost
    OR NEW.delay_note IS DISTINCT FROM OLD.delay_note
    OR NEW.latitude IS DISTINCT FROM OLD.latitude
    OR NEW.longitude IS DISTINCT FROM OLD.longitude
    OR NEW.location_accuracy_m IS DISTINCT FROM OLD.location_accuracy_m
    OR NEW.located_at IS DISTINCT FROM OLD.located_at
    OR NEW.version IS DISTINCT FROM OLD.version)
    AND now() > OLD.received_at + interval '24 hours'
  THEN
    RAISE EXCEPTION 'a diary entry is read-only 24 hours after it reached Vento'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'diary_entries_content_window';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER diary_entries_content_window
  BEFORE UPDATE ON diary_entries
  FOR EACH ROW EXECUTE FUNCTION diary_entries_content_window();
--> statement-breakpoint
-- A photo is only ever hidden or restored: its entry, place, files, time and location stay.
CREATE FUNCTION diary_photos_fixed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entry_id IS DISTINCT FROM OLD.entry_id
    OR NEW.position IS DISTINCT FROM OLD.position
    OR NEW.file_id IS DISTINCT FROM OLD.file_id
    OR NEW.thumb_file_id IS DISTINCT FROM OLD.thumb_file_id
    OR NEW.taken_at IS DISTINCT FROM OLD.taken_at
    OR NEW.time_source IS DISTINCT FROM OLD.time_source
    OR NEW.latitude IS DISTINCT FROM OLD.latitude
    OR NEW.longitude IS DISTINCT FROM OLD.longitude
    OR NEW.accuracy_m IS DISTINCT FROM OLD.accuracy_m
    OR NEW.location_source IS DISTINCT FROM OLD.location_source
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a site photo can only be hidden or restored'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'diary_photos_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER diary_photos_fixed
  BEFORE UPDATE ON diary_photos
  FOR EACH ROW EXECUTE FUNCTION diary_photos_fixed();
--> statement-breakpoint
-- Both files of a photo are site photo uploads. ::text: the value is added in 0032, in the same
-- migration transaction.
CREATE FUNCTION diary_photos_purpose() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM files f
    WHERE f.organization_id = NEW.organization_id
      AND f.id IN (NEW.file_id, NEW.thumb_file_id)
      AND f.purpose::text = 'site_photo') <> 2
  THEN
    RAISE EXCEPTION 'a diary photo must be two site photo uploads'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'diary_photos_purpose';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER diary_photos_purpose
  BEFORE INSERT ON diary_photos
  FOR EACH ROW EXECUTE FUNCTION diary_photos_purpose();
--> statement-breakpoint
-- An issue keeps what was raised, by whom and when; only its status and resolution move.
CREATE FUNCTION project_issues_fixed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.entry_id IS DISTINCT FROM OLD.entry_id
    OR NEW.photo_id IS DISTINCT FROM OLD.photo_id
    OR NEW.type IS DISTINCT FROM OLD.type
    OR NEW.description IS DISTINCT FROM OLD.description
    OR NEW.raised_by_user_id IS DISTINCT FROM OLD.raised_by_user_id
    OR NEW.raised_at IS DISTINCT FROM OLD.raised_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'an issue can only be resolved or reopened'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'project_issues_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_issues_fixed
  BEFORE UPDATE ON project_issues
  FOR EACH ROW EXECUTE FUNCTION project_issues_fixed();
--> statement-breakpoint
-- 0029's rule, extended to the diary: nothing under an archived project, or a project of an
-- archived company, is added or changed. A photo reaches its project through its entry.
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
  BEFORE INSERT OR UPDATE ON diary_entries
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE ON diary_photos
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE ON project_issues
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too (0029's function).
CREATE TRIGGER diary_entries_no_truncate
  BEFORE TRUNCATE ON diary_entries
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER diary_photos_no_truncate
  BEFORE TRUNCATE ON diary_photos
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER project_issues_no_truncate
  BEFORE TRUNCATE ON project_issues
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
