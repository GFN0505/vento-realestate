-- Sales slice 7 (plan §3): the guard for calls. The app connects as the table owner, so a trigger,
-- not grants, keeps it. It raises check_violation naming itself in CONSTRAINT (isGuardViolation
-- tells guards apart), and pins its search_path.

-- A call is logged on a live sale (offered or active), about its own buyer; a promise to pay is
-- dated from the Lagos day of logging to 30 days ahead (question 10). The sale's row is read
-- FOR SHARE, so a sale ending at the same moment waits for this call (or this call for it).
-- Afterwards a call never changes and is never deleted: a wrong log is corrected by another.
CREATE FUNCTION sales_calls_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  lagos_today date := (now() AT TIME ZONE 'Africa/Lagos')::date;
  sale_status text;
  sale_contact uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a call is kept as logged; log another to correct it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_calls_flow';
  END IF;
  SELECT s.status::text, s.contact_id INTO sale_status, sale_contact
    FROM subscriptions s
    WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id
    FOR SHARE;
  IF sale_status IS NULL OR sale_status NOT IN ('offered', 'active')
    OR NEW.contact_id IS DISTINCT FROM sale_contact
    OR (NEW.promise_on IS NOT NULL
      AND (NEW.promise_on < lagos_today OR NEW.promise_on > lagos_today + 30))
  THEN
    RAISE EXCEPTION 'a call is logged on a live sale, about its buyer, with a promise within 30 days'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_calls_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_calls_flow
  BEFORE INSERT OR UPDATE OR DELETE ON sales_calls
  FOR EACH ROW EXECUTE FUNCTION sales_calls_flow();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too (0047's function).
CREATE TRIGGER sales_calls_no_truncate BEFORE TRUNCATE ON sales_calls
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
