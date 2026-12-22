-- Payments slice 5 (Sales slice 7 plan §3, decision 0051): the guards for refunds. The app
-- connects as the table owner, so triggers, not grants, keep them. Each raises check_violation
-- naming itself in CONSTRAINT (isGuardViolation tells guards apart), and pins its search_path.

-- A refund is recorded only as its sale ends (the sale already reads cancelled or defaulted in
-- this transaction), from the sale's counted receipts exactly (received and its naira figure, each
-- receipt at its own rate) and at the sale's own fixed rate. Then it is frozen: only updated_at
-- may move. It is never deleted.
CREATE FUNCTION refunds_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sale_status text;
  sale_rate numeric;
  counted numeric;
  counted_ngn numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a refund is kept as recorded'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'refunds_flow';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) - 'updated_at' IS DISTINCT FROM to_jsonb(OLD) - 'updated_at' THEN
      RAISE EXCEPTION 'a refund is worked out once and never changed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'refunds_flow';
    END IF;
    RETURN NEW;
  END IF;
  SELECT s.status::text, s.fx_rate INTO sale_status, sale_rate
    FROM subscriptions s
    WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id
    FOR SHARE;
  SELECT coalesce(sum(rc.amount), 0), coalesce(sum(rc.amount_ngn), 0)
    INTO counted, counted_ngn
    FROM receipts rc
    WHERE rc.organization_id = NEW.organization_id AND rc.subscription_id = NEW.subscription_id
      AND rc.status <> 'reversed';
  IF sale_status IS NULL OR sale_status NOT IN ('cancelled', 'defaulted')
    OR NEW.received <> counted
    OR NEW.received_ngn <> counted_ngn
    OR NEW.fx_rate IS DISTINCT FROM sale_rate
  THEN
    RAISE EXCEPTION 'a refund is recorded as its sale ends, from what the sale received'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'refunds_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER refunds_flow
  BEFORE INSERT OR UPDATE OR DELETE ON refunds
  FOR EACH ROW EXECUTE FUNCTION refunds_flow();
--> statement-breakpoint
CREATE TRIGGER refunds_no_truncate BEFORE TRUNCATE ON refunds
  FOR EACH STATEMENT EXECUTE FUNCTION payments_no_truncate();
--> statement-breakpoint

-- A refund payment fits what is still due: under the refund row's lock, the payments so far plus
-- this one never pass the refund due, so two recorded at once can't overpay it together. It comes
-- from a live account (the keys already keep it the refund's company and currency), on a day no
-- later than today in Lagos and no earlier than the sale's own date (PR 5 tightens this to the
-- ending's date). Never changed or deleted.
CREATE FUNCTION refund_payments_fit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  refund_due numeric;
  paid_so_far numeric;
  sale_date date;
  account_archived timestamptz;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a refund payment is kept as recorded'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'refund_payments_fit';
  END IF;
  SELECT r.due INTO refund_due
    FROM refunds r
    WHERE r.organization_id = NEW.organization_id AND r.id = NEW.refund_id
    FOR UPDATE;
  SELECT coalesce(sum(p.amount), 0) INTO paid_so_far
    FROM refund_payments p
    WHERE p.organization_id = NEW.organization_id AND p.refund_id = NEW.refund_id;
  SELECT s.subscribed_on INTO sale_date
    FROM subscriptions s
    WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id;
  SELECT a.archived_at INTO account_archived
    FROM collection_accounts a
    WHERE a.organization_id = NEW.organization_id AND a.id = NEW.collection_account_id;
  IF refund_due IS NULL
    OR paid_so_far + NEW.amount > refund_due
    OR account_archived IS NOT NULL
    OR NEW.paid_on > (now() AT TIME ZONE 'Africa/Lagos')::date
    OR NEW.paid_on < sale_date
  THEN
    RAISE EXCEPTION 'a refund payment fits what is still due, from a live account, on a day that fits'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'refund_payments_fit';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER refund_payments_fit
  BEFORE INSERT OR UPDATE OR DELETE ON refund_payments
  FOR EACH ROW EXECUTE FUNCTION refund_payments_fit();
--> statement-breakpoint
CREATE TRIGGER refund_payments_no_truncate BEFORE TRUNCATE ON refund_payments
  FOR EACH STATEMENT EXECUTE FUNCTION payments_no_truncate();
