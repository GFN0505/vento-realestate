-- Boundary guards (land slice 3, plan §3). As in 0021 and 0023: the app connects as the table
-- owner, so triggers keep these, each raising check_violation naming itself in CONSTRAINT
-- (isGuardViolation). The services check every rule first under the parcel's lock; a hit means a
-- write that skipped them.

-- An archived parcel, or a parcel of an archived company, is read-only: its boundary is neither
-- added, replaced nor removed. Backs up assertWritable; the service locks the parcel row first, as
-- every land write does.
CREATE FUNCTION parcel_boundaries_parcel_active() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target parcel_boundaries%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN target := OLD; ELSE target := NEW; END IF;
  IF EXISTS (
    SELECT 1 FROM parcels p
    JOIN entities e ON e.organization_id = p.organization_id AND e.id = p.entity_id
    WHERE p.organization_id = target.organization_id AND p.id = target.parcel_id
      AND (p.archived_at IS NOT NULL OR e.status::text = 'archived')
  ) THEN
    RAISE EXCEPTION 'the boundary of an archived parcel, or of a parcel of an archived company, cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'parcel_boundaries_parcel_active';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER parcel_boundaries_parcel_active
  BEFORE INSERT OR UPDATE OR DELETE ON parcel_boundaries
  FOR EACH ROW EXECUTE FUNCTION parcel_boundaries_parcel_active();
--> statement-breakpoint
-- A boundary stays with its parcel: Activity, the audit trail and the 1:1 key read it by both.
CREATE FUNCTION parcel_boundaries_fixed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.parcel_id IS DISTINCT FROM OLD.parcel_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a boundary stays on its parcel'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'parcel_boundaries_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER parcel_boundaries_fixed
  BEFORE UPDATE ON parcel_boundaries
  FOR EACH ROW EXECUTE FUNCTION parcel_boundaries_fixed();
--> statement-breakpoint
CREATE TRIGGER parcel_boundaries_no_truncate
  BEFORE TRUNCATE ON parcel_boundaries
  FOR EACH STATEMENT EXECUTE FUNCTION land_no_truncate();
--> statement-breakpoint
-- A coordinate system is never deleted (boundaries point at it), and its parameters never change
-- in place: a correction is a new version (decision 0028). Only its label, note and whether it's
-- offered may change, and who verified it may be recorded once, never rewritten.
CREATE FUNCTION coordinate_systems_kept() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'a coordinate system cannot be deleted; stop offering it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'coordinate_systems_kept';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.code IS DISTINCT FROM OLD.code
    OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.epsg IS DISTINCT FROM OLD.epsg
    OR NEW.proj4 IS DISTINCT FROM OLD.proj4
    OR NEW.transformation IS DISTINCT FROM OLD.transformation
    OR NEW.accuracy_m IS DISTINCT FROM OLD.accuracy_m
    OR NEW.use_min_lng IS DISTINCT FROM OLD.use_min_lng
    OR NEW.use_min_lat IS DISTINCT FROM OLD.use_min_lat
    OR NEW.use_max_lng IS DISTINCT FROM OLD.use_max_lng
    OR NEW.use_max_lat IS DISTINCT FROM OLD.use_max_lat
    OR NEW.source IS DISTINCT FROM OLD.source
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a coordinate system''s parameters never change; add a new version'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'coordinate_systems_fixed';
  END IF;
  IF (OLD.verified_by IS NOT NULL AND NEW.verified_by IS DISTINCT FROM OLD.verified_by)
    OR (OLD.verified_at IS NOT NULL AND NEW.verified_at IS DISTINCT FROM OLD.verified_at)
  THEN
    RAISE EXCEPTION 'who verified a coordinate system is recorded once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'coordinate_systems_verified_kept';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER coordinate_systems_kept
  BEFORE UPDATE OR DELETE ON coordinate_systems
  FOR EACH ROW EXECUTE FUNCTION coordinate_systems_kept();
--> statement-breakpoint
CREATE TRIGGER coordinate_systems_no_truncate
  BEFORE TRUNCATE ON coordinate_systems
  FOR EACH STATEMENT EXECUTE FUNCTION coordinate_systems_kept();
--> statement-breakpoint
-- A state's default is history: never deleted, and a row only ever closes (effective_to set
-- once, today or later: a past date would rewrite which default applied). A new default is a new
-- row from the day the old one closes.
CREATE FUNCTION coordinate_system_defaults_kept() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'a coordinate system default cannot be deleted; close it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'coordinate_system_defaults_kept';
  END IF;
  IF OLD.effective_to IS NOT NULL
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.state IS DISTINCT FROM OLD.state
    OR NEW.coordinate_system_code IS DISTINCT FROM OLD.coordinate_system_code
    OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
    OR NEW.source IS DISTINCT FROM OLD.source
    OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a coordinate system default only closes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'coordinate_system_defaults_fixed';
  END IF;
  IF NEW.effective_to < current_date THEN
    RAISE EXCEPTION 'a coordinate system default closes today or later'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'coordinate_system_defaults_no_backdating';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER coordinate_system_defaults_kept
  BEFORE UPDATE OR DELETE ON coordinate_system_defaults
  FOR EACH ROW EXECUTE FUNCTION coordinate_system_defaults_kept();
--> statement-breakpoint
CREATE TRIGGER coordinate_system_defaults_no_truncate
  BEFORE TRUNCATE ON coordinate_system_defaults
  FOR EACH STATEMENT EXECUTE FUNCTION coordinate_system_defaults_kept();
--> statement-breakpoint
-- The code is a foreign key in all but name (a default follows the newest version of a code, so
-- it can't point at one row): it must name a coordinate system that exists. And a new row can't
-- start out closed in the past.
CREATE FUNCTION coordinate_system_defaults_code_exists() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.effective_to < current_date THEN
    RAISE EXCEPTION 'a coordinate system default closes today or later'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'coordinate_system_defaults_no_backdating';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM coordinate_systems s WHERE s.code = NEW.coordinate_system_code) THEN
    RAISE EXCEPTION 'a coordinate system default names a coordinate system that exists'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'coordinate_system_defaults_code_exists';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER coordinate_system_defaults_code_exists
  BEFORE INSERT ON coordinate_system_defaults
  FOR EACH ROW EXECUTE FUNCTION coordinate_system_defaults_code_exists();
