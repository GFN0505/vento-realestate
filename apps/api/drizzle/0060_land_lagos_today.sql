-- Code review (9 Dec 2026): 0026's coordinate-system default guards compared dates with
-- current_date, which follows the session's time zone (UTC on the server). Between 00:00 and
-- 01:00 Lagos the two days differ, so closing a default "today" was refused. Lagos today, always.
CREATE OR REPLACE FUNCTION coordinate_system_defaults_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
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
  IF NEW.effective_to < (now() AT TIME ZONE 'Africa/Lagos')::date THEN
    RAISE EXCEPTION 'a coordinate system default closes today or later'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'coordinate_system_defaults_no_backdating';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION coordinate_system_defaults_code_exists() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.effective_to < (now() AT TIME ZONE 'Africa/Lagos')::date THEN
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
