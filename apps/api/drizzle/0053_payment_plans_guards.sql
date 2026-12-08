-- Payment plan templates (payments slice 1, plan §3). The app connects as the table owner, so
-- triggers, not grants, keep these. Each raises check_violation naming itself in CONSTRAINT
-- (isGuardViolation tells them apart), and every function pins its search_path, as 0047's do.

-- A template keeps who it belongs to and who made it: it can be retired, restored, edited or
-- (unused) deleted, never moved to another organization. From Sales slice 3, subscriptions name
-- it with a restricting foreign key, so a used template can't be deleted either.
CREATE FUNCTION payment_plan_templates_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a payment plan template cannot be moved or re-attributed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_plan_templates_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_plan_templates_fixed
  BEFORE UPDATE ON payment_plan_templates
  FOR EACH ROW EXECUTE FUNCTION payment_plan_templates_fixed();
--> statement-breakpoint
-- A template's projects are replaced (delete and insert), never edited in place, so a row always
-- means "this template on this project" from the moment it was written.
CREATE FUNCTION payment_plan_template_projects_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'a template''s project is replaced, never changed'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_plan_template_projects_fixed';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_plan_template_projects_fixed
  BEFORE UPDATE ON payment_plan_template_projects
  FOR EACH ROW EXECUTE FUNCTION payment_plan_template_projects_fixed();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too.
CREATE FUNCTION payments_no_truncate() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'payments history cannot be truncated'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'payments_no_truncate';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_plan_templates_no_truncate BEFORE TRUNCATE ON payment_plan_templates
  FOR EACH STATEMENT EXECUTE FUNCTION payments_no_truncate();
--> statement-breakpoint
CREATE TRIGGER payment_plan_template_projects_no_truncate
  BEFORE TRUNCATE ON payment_plan_template_projects
  FOR EACH STATEMENT EXECUTE FUNCTION payments_no_truncate();
--> statement-breakpoint
-- Idempotent: the four starter plans (spec, question 3) for every organization that has no
-- template yet, so organizations from before payments see them once `sales` is available to them.
-- The same values as STARTER_TEMPLATES in packages/shared/src/payments/catalog.ts (a test keeps
-- them equal); new organizations get them at sign-up. Made by System (created_by_user_id null).
INSERT INTO payment_plan_templates (organization_id, name, deposit_min_percent, max_months,
  price_change_percent, all_projects, is_default)
SELECT o.id, s.name, s.deposit_min_percent, s.max_months, 0, true, s.is_default
FROM organizations o
CROSS JOIN (VALUES
  (1, 'Outright', 100.00, 0, false),
  (2, '6 months', 40.00, 6, false),
  (3, '12 months', 30.00, 12, true),
  (4, '24 months', 30.00, 24, false)
) AS s (ord, name, deposit_min_percent, max_months, is_default)
WHERE NOT EXISTS (
  SELECT 1 FROM payment_plan_templates t WHERE t.organization_id = o.id
)
ORDER BY o.id, s.ord;
