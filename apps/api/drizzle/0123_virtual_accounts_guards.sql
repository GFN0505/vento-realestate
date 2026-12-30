-- Finance slice 11 PR 3 (plan §3 "0123"; decision 0088): the guards on buyers' virtual accounts.
-- The app connects as the table owner, so triggers, not grants, keep these; every function pins
-- its search_path (0057's rule) and raises check_violation naming itself in CONSTRAINT. The
-- table is new and empty.

-- 1. virtual_accounts_flow. A row is born pending, empty of Paystack's answer, under a live
--    connection of its company. It moves only pending → active | failed, failed → pending, and
--    pending | active | failed → retired. Its company, buyer and connection never change. The
--    Paystack customer, once written, never changes. An active row's account (number, bank,
--    name, Paystack's id, when it was assigned) never changes: it may only be retired. A retired
--    row never changes. Delete and truncate are refused.
CREATE FUNCTION virtual_accounts_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_free text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a virtual account is never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'virtual_accounts_flow',
        DETAIL = 'delete';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text <> 'pending' OR NEW.paystack_customer_code IS NOT NULL
      OR NEW.paystack_account_id IS NOT NULL OR NEW.account_number IS NOT NULL
      OR NEW.assigned_at IS NOT NULL OR NEW.retired_at IS NOT NULL OR NEW.attempts <> 0
      OR NEW.throttles <> 0 OR NEW.failure IS NOT NULL OR NEW.provider_message IS NOT NULL
      OR NEW.lease_token IS NOT NULL
    THEN
      RAISE EXCEPTION 'a virtual account starts pending, with nothing from Paystack yet'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'virtual_accounts_flow',
          DETAIL = 'insert';
    END IF;
    -- virtual_accounts_connection_live: only a live connection's company gets new accounts.
    IF NOT EXISTS (SELECT 1 FROM paystack_connections c
      WHERE c.organization_id = NEW.organization_id AND c.entity_id = NEW.entity_id
        AND c.id = NEW.connection_id AND c.status::text = 'live')
    THEN
      RAISE EXCEPTION 'a virtual account is made only under a live Paystack connection'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'virtual_accounts_connection_live',
          DETAIL = 'connection_not_live';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.connection_id IS DISTINCT FROM OLD.connection_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.paystack_customer_code IS NOT NULL
      AND NEW.paystack_customer_code IS DISTINCT FROM OLD.paystack_customer_code)
  THEN
    RAISE EXCEPTION 'a virtual account keeps its company, buyer, connection and customer'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'virtual_accounts_flow',
        DETAIL = 'fixed';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
      (OLD.status::text = 'pending' AND NEW.status::text IN ('active', 'failed'))
      OR (OLD.status::text = 'failed' AND NEW.status::text = 'pending')
      OR (OLD.status::text IN ('pending', 'active', 'failed') AND NEW.status::text = 'retired'))
  THEN
    RAISE EXCEPTION 'a virtual account can''t move from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'virtual_accounts_flow',
        DETAIL = 'status';
  END IF;

  IF OLD.status::text = 'retired' THEN
    RAISE EXCEPTION 'a retired virtual account never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'virtual_accounts_flow',
        DETAIL = 'retired';
  END IF;

  IF OLD.status::text = 'active' THEN
    -- Only retiring it: the account buyers were given stays exactly as it was.
    v_free := ARRAY['updated_at', 'status', 'retired_at', 'retired_reason'];
    IF (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free) THEN
      RAISE EXCEPTION 'an active virtual account can only be retired'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'virtual_accounts_flow',
          DETAIL = 'active';
    END IF;
  END IF;

  IF NEW.status::text <> 'retired'
    AND (NEW.retired_at IS NOT NULL OR NEW.retired_reason IS NOT NULL)
  THEN
    RAISE EXCEPTION 'only a retired virtual account has a retirement'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'virtual_accounts_flow',
        DETAIL = 'retired_fields';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER virtual_accounts_flow
  BEFORE INSERT OR UPDATE OR DELETE ON virtual_accounts
  FOR EACH ROW EXECUTE FUNCTION virtual_accounts_flow();
--> statement-breakpoint
CREATE TRIGGER virtual_accounts_no_truncate
  BEFORE TRUNCATE ON virtual_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION paystack_no_truncate();
