-- schedule_rows_balance (0057), the same checks, with its schedule reads keyed by subscription
-- alone. The trigger runs once per row written; filtered by organization too, a cached plan may
-- walk the organization's rows through an organization-led index every time, which made a
-- 2,000-sale register import (25,000 rows written in one transaction) take over a minute at
-- commit. A subscription's rows all carry its organization (the composite foreign key), so the
-- subscription alone picks the same rows, through schedule_rows_position_unique.
CREATE OR REPLACE FUNCTION schedule_rows_balance() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  sub_id uuid;
  org_id uuid;
  expected numeric;
  open_sale boolean;
  newest smallint;
  live_count integer;
  live_sum numeric;
BEGIN
  IF TG_TABLE_NAME = 'subscriptions' THEN
    sub_id := NEW.id;
  ELSE
    sub_id := NEW.subscription_id;
  END IF;
  org_id := NEW.organization_id;
  SELECT s.contract_price + coalesce((SELECT sum(c.amount) FROM subscription_charges c
      WHERE c.organization_id = s.organization_id AND c.subscription_id = s.id), 0),
    s.status::text IN ('offered', 'active', 'completed')
    INTO expected, open_sale
    FROM subscriptions s WHERE s.organization_id = org_id AND s.id = sub_id;
  SELECT max(r.version) INTO newest FROM schedule_rows r WHERE r.subscription_id = sub_id;
  SELECT count(*), coalesce(sum(r.amount), 0) INTO live_count, live_sum FROM schedule_rows r
    WHERE r.subscription_id = sub_id AND r.version = newest AND r.voided_at IS NULL;
  IF (live_count = 0 AND open_sale) OR (live_count > 0 AND live_sum <> expected) THEN
    RAISE EXCEPTION 'a schedule must add up to the contract price plus charges'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_balance';
  END IF;
  -- Each charge has exactly one live row of the newest version, for exactly its amount.
  IF live_count > 0 AND EXISTS (
    SELECT 1 FROM subscription_charges c
    WHERE c.organization_id = org_id AND c.subscription_id = sub_id
      AND (SELECT count(*) FILTER (WHERE r.amount = c.amount) = 1 AND count(*) = 1
        FROM schedule_rows r
        WHERE r.subscription_id = sub_id
          AND r.subscription_charge_id = c.id AND r.version = newest
          AND r.voided_at IS NULL) IS NOT TRUE)
  THEN
    RAISE EXCEPTION 'each charge has one schedule row for its amount'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_balance';
  END IF;
  -- A foreign charge is its naira amount at the sale's rate, to the kobo (pence), half up.
  IF EXISTS (
    SELECT 1 FROM subscription_charges c
    JOIN subscriptions s ON s.organization_id = c.organization_id AND s.id = c.subscription_id
    WHERE c.organization_id = org_id AND c.subscription_id = sub_id
      AND c.amount <> CASE WHEN s.fx_rate IS NULL THEN c.amount_ngn
        ELSE round(c.amount_ngn / s.fx_rate, 2) END)
  THEN
    RAISE EXCEPTION 'a charge must be its naira amount at the sale''s rate'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'schedule_rows_balance';
  END IF;
  RETURN NULL;
END;
$$;
