-- Finance slice 7 PR 2 (plan §3 `0105` item 6, §12; carried from PR 1's review): a sale's
-- revaluation input is in the sale's own currency and names the sale's buyer and project, as the
-- post service writes it (fx/post-run.ts takes them from the sale) and as the posted 2220 line
-- carries them, so the deferred entry check (fx_revaluation_entry_check) and this one agree on
-- every dimension. Closes 0105's TODO. The sale is read plainly, never locked here: the run holds
-- its units' projects, buyers and sales FOR KEY SHARE before the books row (holdBooks' order,
-- fx/post-run.ts), and a lock taken here, after the books row, could deadlock with a money path
-- that holds the sale and waits for the books. Replaced in place: the trigger keeps calling the function,
-- every other rule is 0105's, word for word. No existing row changes (inputs are append-only and
-- were first written by this PR's service); the function swap takes no table lock beyond the
-- catalog's.
CREATE OR REPLACE FUNCTION fx_revaluation_lines_check() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  run record;
  acct record;
  r record;
  sale record;
  v_found boolean;
  v_off timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('fx-revaluation:' || NEW.revaluation_id::text, 0));
  SELECT v.entity_id, v.revalued_on INTO run FROM fx_revaluations v
    WHERE v.organization_id = NEW.organization_id AND v.id = NEW.revaluation_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM posting_links p
      WHERE p.organization_id = NEW.organization_id AND p.source_id = NEW.revaluation_id
        AND p.source_type::text IN ('fx_revaluation', 'opening_revaluation')) THEN
    RAISE EXCEPTION 'a posted revaluation takes no more inputs: run the date again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'run_posted';
  END IF;
  SELECT a.revalues, a.currency::text AS currency, a.archived_at, a.entity_id,
      a.collection_account_id INTO acct
    FROM ledger_accounts a WHERE a.organization_id = NEW.organization_id AND a.id = NEW.account_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NOT acct.revalues THEN
    RAISE EXCEPTION 'only accounts that revalue take revaluation inputs'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'not_revalued';
  END IF;
  IF acct.currency IS NOT NULL AND acct.currency <> NEW.currency::text THEN
    RAISE EXCEPTION 'an input is in its account''s currency'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'currency';
  END IF;
  IF (acct.collection_account_id IS NOT NULL AND (acct.entity_id <> NEW.entity_id
        OR NEW.collection_account_id IS DISTINCT FROM acct.collection_account_id))
      OR (acct.collection_account_id IS NULL AND NEW.collection_account_id IS NOT NULL) THEN
    RAISE EXCEPTION 'a bank account''s input is in its company, for that account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'bank_account';
  END IF;
  IF NEW.subscription_id IS NOT NULL THEN
    SELECT s.currency::text AS currency, s.contact_id, s.project_id INTO sale
      FROM subscriptions s
      WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id
        AND s.entity_id = NEW.entity_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'an input''s sale is one of its company''s'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
          DETAIL = 'sale';
    END IF;
    IF sale.currency <> NEW.currency::text THEN
      RAISE EXCEPTION 'a sale''s input is in the sale''s currency'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
          DETAIL = 'sale_currency';
    END IF;
    IF NEW.contact_id IS DISTINCT FROM sale.contact_id
      OR NEW.project_id IS DISTINCT FROM sale.project_id THEN
      RAISE EXCEPTION 'a sale''s input names the sale''s buyer and project'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
          DETAIL = 'sale_dimensions';
    END IF;
  END IF;
  IF NEW.difference_ngn <> 0 THEN
    SELECT true, c.switched_off_at INTO v_found, v_off FROM ledger_account_companies c
      WHERE c.organization_id = NEW.organization_id AND c.entity_id = NEW.entity_id
        AND c.account_id = NEW.account_id;
    IF acct.archived_at IS NOT NULL OR v_found IS NOT TRUE OR v_off IS NOT NULL THEN
      RAISE EXCEPTION 'an input that moves naira is on an account live and on in its company'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
          DETAIL = 'account_unusable';
    END IF;
  END IF;
  SELECT f.currency::text AS currency, f.rate, f.source::text AS source, f.rate_date,
      f.withdrawn_at INTO r
    FROM fx_rates f WHERE f.organization_id = NEW.organization_id AND f.id = NEW.fx_rate_id
    FOR SHARE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF r.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'a withdrawn rate revalues nothing'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'rate_withdrawn';
  END IF;
  IF r.currency <> NEW.currency::text OR r.rate <> NEW.fx_rate
    OR r.source <> NEW.fx_rate_source::text OR r.rate_date <> NEW.fx_rate_date THEN
    RAISE EXCEPTION 'an input copies its rate''s currency, value, source and date'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'rate_copy';
  END IF;
  IF NEW.fx_rate_date > run.revalued_on THEN
    RAISE EXCEPTION 'a rate dated after the run can''t revalue it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'rate_after';
  END IF;
  RETURN NEW;
END;
$$;
