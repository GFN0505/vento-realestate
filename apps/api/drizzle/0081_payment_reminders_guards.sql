-- Payments slice 4 (Sales slice 7 plan §3, decision 0052): the guards for reminders. The app
-- connects as the table owner, so triggers, not grants, keep them. Each raises check_violation
-- naming itself in CONSTRAINT (isGuardViolation tells guards apart), and pins its search_path.

-- The Lagos day a reminder may be recorded or retried on. `vento.reminders_today` lets a test
-- run the job on another day inside its own transaction; the app never sets it, and it is no
-- weaker than session_replication_role, which a table owner can set anyway.
CREATE FUNCTION payment_reminders_today() RETURNS date
LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT coalesce(nullif(current_setting('vento.reminders_today', true), '')::date,
    (now() AT TIME ZONE 'Africa/Lagos')::date)
$$;
--> statement-breakpoint

-- A reminder is recorded `sending` (first attempt) on today's Lagos date for an active sale, to
-- the sale's own buyer only; the sale's row is read FOR SHARE, so a sale ending at the same moment waits for it (or
-- it for the ending). Afterwards only its status moves: sending → sent | failed | unknown, and
-- failed → sending to retry on its own Lagos day (attempts + 1, at most 3). What it said, who
-- sent it and when are kept as they were; it is never deleted.
CREATE FUNCTION payment_reminders_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sale_status text;
  sale_contact uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a reminder is kept as sent'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_reminders_flow';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT s.status::text, s.contact_id INTO sale_status, sale_contact
      FROM subscriptions s
      WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id
      FOR SHARE;
    IF sale_status IS DISTINCT FROM 'active'
      OR NEW.contact_id IS DISTINCT FROM sale_contact
      OR NEW.status <> 'sending'
      OR NEW.attempts <> 1
      OR NEW.sent_on IS DISTINCT FROM payment_reminders_today()
    THEN
      RAISE EXCEPTION 'a reminder starts as sending, today, for an active sale, to its buyer'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_reminders_flow';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.channel IS DISTINCT FROM OLD.channel
    OR NEW.sent_on IS DISTINCT FROM OLD.sent_on
    OR NEW.sent_by_user_id IS DISTINCT FROM OLD.sent_by_user_id
    OR NEW.facts IS DISTINCT FROM OLD.facts
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NOT (
      (OLD.status = 'sending' AND NEW.status IN ('sent', 'failed', 'unknown')
        AND NEW.attempts = OLD.attempts)
      OR (OLD.status = 'failed' AND NEW.status = 'sending'
        AND NEW.attempts = OLD.attempts + 1 AND NEW.attempts <= 3
        AND OLD.sent_on = payment_reminders_today())
    )
  THEN
    RAISE EXCEPTION 'a reminder only moves sending → sent, failed or unknown, or failed → sending'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_reminders_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_reminders_flow
  BEFORE INSERT OR UPDATE OR DELETE ON payment_reminders
  FOR EACH ROW EXECUTE FUNCTION payment_reminders_flow();
--> statement-breakpoint
CREATE TRIGGER payment_reminders_no_truncate BEFORE TRUNCATE ON payment_reminders
  FOR EACH STATEMENT EXECUTE FUNCTION payments_no_truncate();
--> statement-breakpoint

-- A row and stage is recorded only by an automatic reminder (manual ones cover no stage), and is
-- never changed or deleted: the stage counts as sent for good, even across days and versions.
-- The composite keys already keep the reminder and the row on the same sale.
CREATE FUNCTION payment_reminder_rows_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  reminder_kind text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a reminded stage is kept for good'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_reminder_rows_flow';
  END IF;
  SELECT r.kind::text INTO reminder_kind
    FROM payment_reminders r
    WHERE r.organization_id = NEW.organization_id AND r.id = NEW.reminder_id;
  IF reminder_kind IS DISTINCT FROM 'automatic' THEN
    RAISE EXCEPTION 'only an automatic reminder covers a stage'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_reminder_rows_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_reminder_rows_flow
  BEFORE INSERT OR UPDATE OR DELETE ON payment_reminder_rows
  FOR EACH ROW EXECUTE FUNCTION payment_reminder_rows_flow();
--> statement-breakpoint
CREATE TRIGGER payment_reminder_rows_no_truncate BEFORE TRUNCATE ON payment_reminder_rows
  FOR EACH STATEMENT EXECUTE FUNCTION payments_no_truncate();
--> statement-breakpoint

-- A request key's record is written once and kept: a changed answer could let a retry send twice.
CREATE FUNCTION payment_reminder_requests_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'a reminder request is kept as answered'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_reminder_requests_kept';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_reminder_requests_kept
  BEFORE UPDATE OR DELETE ON payment_reminder_requests
  FOR EACH ROW EXECUTE FUNCTION payment_reminder_requests_kept();
