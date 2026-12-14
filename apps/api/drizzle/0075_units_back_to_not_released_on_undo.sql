-- units_status_moves (0072), plus one move: an undone sales register import puts a matched unit
-- back to `not_released` when that is what it was (code review 1). Only while its imported sale
-- still exists and that sale's job is being undone in this transaction (import_undoing).
CREATE OR REPLACE FUNCTION units_status_moves() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was text := OLD.status::text;
  now_status text := NEW.status::text;
BEGIN
  IF was = now_status
    OR (was = 'available' AND now_status IN ('not_released', 'reserved'))
    OR (was = 'not_released' AND now_status = 'available')
    OR (was = 'reserved' AND now_status IN ('available', 'subscribed'))
    OR (was = 'subscribed' AND now_status IN ('allocated', 'available'))
    OR (was = 'allocated' AND now_status IN ('handed_over', 'available'))
  THEN
    RETURN NEW;
  END IF;
  IF was IN ('available', 'not_released') AND now_status = 'subscribed'
    AND EXISTS (SELECT 1 FROM subscriptions s
      WHERE s.organization_id = NEW.organization_id AND s.unit_id = NEW.id
        AND s.status::text IN ('offered', 'active', 'completed')
        -- Only during the import's commit, while its job is still staged.
        AND EXISTS (SELECT 1 FROM import_jobs j
          WHERE j.organization_id = s.organization_id AND j.id = s.import_job_id
            AND j.status::text = 'staged'))
  THEN
    RETURN NEW;
  END IF;
  IF was = 'subscribed' AND now_status = 'not_released'
    AND EXISTS (SELECT 1 FROM subscriptions s
      WHERE s.organization_id = NEW.organization_id AND s.unit_id = NEW.id
        AND import_undoing(s.organization_id, s.import_job_id))
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a unit cannot move from % to %', was, now_status
    USING ERRCODE = 'check_violation', CONSTRAINT = 'units_status_moves';
END;
$$;
