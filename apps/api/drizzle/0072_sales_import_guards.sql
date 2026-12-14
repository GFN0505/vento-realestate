-- Sales slice 5 and payments slice 3 (plan §3, decision 0048): the guards for imported sales.
-- The app connects as the table owner, so triggers, not grants, keep these. Each raises
-- check_violation naming itself in CONSTRAINT (isGuardViolation tells them apart), and every
-- function pins its search_path. 0071 added 'sales_register' to import_kind in this same
-- transaction, so kinds and statuses are compared as text throughout.
--
-- The one exception to "history is never deleted": records an import created may be deleted only
-- inside the transaction that undoes it. import_undoing() is true only while the job is `undone`
-- with undone_at = now(), and now() is the transaction's start, so a later transaction (or one
-- that merely reads an undone job) can't use it. The service writes undone_at = now() in SQL.

CREATE FUNCTION import_undoing(org uuid, job uuid) RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT job IS NOT NULL AND EXISTS (
    SELECT 1 FROM import_jobs j
    WHERE j.organization_id = org AND j.id = job
      AND j.status::text = 'undone' AND j.undone_at = now())
$$;
--> statement-breakpoint
-- A job is born staged (or already discarded, which goes nowhere): no job can start out imported
-- or undone and lend its stamp to the exception above.
CREATE FUNCTION import_jobs_born_staged() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.status::text NOT IN ('staged', 'discarded') THEN
    RAISE EXCEPTION 'an import starts staged'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_born_staged';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER import_jobs_born_staged
  BEFORE INSERT ON import_jobs
  FOR EACH ROW EXECUTE FUNCTION import_jobs_born_staged();
--> statement-breakpoint
-- A sales register import is undone at now(), the undoing transaction's own start (so its delete
-- exceptions hold in that transaction only), and only while its 7 days last. BoQ jobs keep 0037's
-- rule: their Undo is stamped by the service's clock.
CREATE FUNCTION import_jobs_undone_now() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.kind::text = 'sales_register' AND OLD.status::text = 'imported'
    AND NEW.status::text = 'undone'
    AND (NEW.undone_at IS DISTINCT FROM now() OR OLD.undo_until IS NULL
      OR now() > OLD.undo_until)
  THEN
    RAISE EXCEPTION 'a sales register import is undone now, within its 7 days'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_jobs_undone_now';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER import_jobs_undone_now
  BEFORE UPDATE ON import_jobs
  FOR EACH ROW EXECUTE FUNCTION import_jobs_undone_now();
--> statement-breakpoint
-- A record carries the import that created it, written while that sales register import is
-- being imported (still staged, in its commit transaction), and never changes afterwards.
CREATE FUNCTION import_stamp_born() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.import_job_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM import_jobs j
    WHERE j.organization_id = NEW.organization_id AND j.id = NEW.import_job_id
      AND j.kind::text = 'sales_register' AND j.status::text = 'staged')
  THEN
    RAISE EXCEPTION 'only a sales register import being imported stamps a record'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_stamp_born';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER import_stamp_born BEFORE INSERT ON units
  FOR EACH ROW EXECUTE FUNCTION import_stamp_born();
--> statement-breakpoint
CREATE TRIGGER import_stamp_born BEFORE INSERT ON contacts
  FOR EACH ROW EXECUTE FUNCTION import_stamp_born();
--> statement-breakpoint
CREATE TRIGGER import_stamp_born BEFORE INSERT ON buyer_profiles
  FOR EACH ROW EXECUTE FUNCTION import_stamp_born();
--> statement-breakpoint
CREATE TRIGGER import_stamp_born BEFORE INSERT ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION import_stamp_born();
--> statement-breakpoint
CREATE TRIGGER import_stamp_born BEFORE INSERT ON receipts
  FOR EACH ROW EXECUTE FUNCTION import_stamp_born();
--> statement-breakpoint
CREATE FUNCTION import_stamp_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.import_job_id IS DISTINCT FROM OLD.import_job_id THEN
    RAISE EXCEPTION 'the import that created a record never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'import_stamp_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER import_stamp_fixed BEFORE UPDATE ON units
  FOR EACH ROW EXECUTE FUNCTION import_stamp_fixed();
--> statement-breakpoint
CREATE TRIGGER import_stamp_fixed BEFORE UPDATE ON contacts
  FOR EACH ROW EXECUTE FUNCTION import_stamp_fixed();
--> statement-breakpoint
CREATE TRIGGER import_stamp_fixed BEFORE UPDATE ON buyer_profiles
  FOR EACH ROW EXECUTE FUNCTION import_stamp_fixed();
--> statement-breakpoint
-- 0047's rule, with Undo's exception: a unit is archived, never deleted, unless its import is
-- being undone in this transaction.
CREATE OR REPLACE FUNCTION units_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF import_undoing(OLD.organization_id, OLD.import_job_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'a unit cannot be deleted; archive it'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'units_never_deleted';
END;
$$;
--> statement-breakpoint
-- 0057's rule, with Undo's exception for an imported subscription and its schedule rows.
-- Reservations, charges, letters and letter terms are never deleted. Each branch reads only its
-- own table's columns (a trigger function is compiled per table).
CREATE OR REPLACE FUNCTION sales_history_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'subscriptions' THEN
    IF import_undoing(OLD.organization_id, OLD.import_job_id) THEN
      RETURN OLD;
    END IF;
  ELSIF TG_TABLE_NAME = 'schedule_rows' THEN
    -- Only the import's own schedule (version 1): a reschedule means Undo was refused.
    IF OLD.version = 1 AND EXISTS (SELECT 1 FROM subscriptions s
      WHERE s.organization_id = OLD.organization_id AND s.id = OLD.subscription_id
        AND import_undoing(s.organization_id, s.import_job_id))
    THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION '% rows are kept: end, void or supersede them instead', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_history_kept';
END;
$$;
--> statement-breakpoint
-- 0041's rule, with Undo's exception: a contact the import created goes with its Undo.
CREATE OR REPLACE FUNCTION contacts_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND import_undoing(OLD.organization_id, OLD.import_job_id) THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a contact cannot be deleted or moved; archive it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contacts_never_deleted';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- 0050's rule, with Undo's exception: a buyer profile the import created goes with its Undo.
CREATE OR REPLACE FUNCTION buyer_profiles_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND import_undoing(OLD.organization_id, OLD.import_job_id) THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a buyer cannot be deleted or moved; archive the buyer role'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'buyer_profiles_never_deleted';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- 0050's rule, with Undo's narrow exception: an empty KYC record (never saved, still "Not
-- collected", no documents) of a buyer the import created goes with its Undo. Saved KYC is AML
-- evidence (MLPPA 2022) and is never deleted, so Undo is refused before it gets here.
CREATE OR REPLACE FUNCTION buyer_kyc_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
    AND OLD.status::text = 'not_collected'
    AND OLD.saved_at IS NULL
    AND OLD.version = 1
    AND NOT EXISTS (SELECT 1 FROM buyer_kyc_documents d
      WHERE d.organization_id = OLD.organization_id AND d.contact_id = OLD.contact_id)
    AND EXISTS (SELECT 1 FROM buyer_profiles b
      WHERE b.organization_id = OLD.organization_id AND b.contact_id = OLD.contact_id
        AND import_undoing(b.organization_id, b.import_job_id))
  THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    -- Once saved, KYC stays saved: nothing can make it look never collected for Undo's exception.
    OR (OLD.saved_at IS NOT NULL AND NEW.saved_at IS NULL)
  THEN
    RAISE EXCEPTION 'a KYC record cannot be deleted or moved, and saved KYC stays saved'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'buyer_kyc_never_deleted';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- 0062's rule, with Undo's exception: an opening position (paid before Vento Real Estate) and its
-- allocations go with its import's Undo. Numbered receipts, reversals and accounts never go.
CREATE OR REPLACE FUNCTION payments_history_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'receipts' THEN
    IF OLD.kind::text = 'opening' AND import_undoing(OLD.organization_id, OLD.import_job_id) THEN
      RETURN OLD;
    END IF;
  ELSIF TG_TABLE_NAME = 'receipt_allocations' THEN
    IF EXISTS (SELECT 1 FROM receipts r
      WHERE r.organization_id = OLD.organization_id AND r.id = OLD.receipt_id
        AND r.kind::text = 'opening' AND import_undoing(r.organization_id, r.import_job_id))
    THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION '% rows are kept: reverse or archive them instead', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'payments_history_kept';
END;
$$;
--> statement-breakpoint
-- 0057's rule, with the import stamp fixed beside the price list and template (decision 0048).
CREATE OR REPLACE FUNCTION subscriptions_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was text := OLD.status::text;
  now_status text := NEW.status::text;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.number IS DISTINCT FROM OLD.number
    OR NEW.sales_agent_user_id IS DISTINCT FROM OLD.sales_agent_user_id
    OR NEW.subscribed_on IS DISTINCT FROM OLD.subscribed_on
    OR NEW.offer_first_until IS DISTINCT FROM OLD.offer_first_until
    OR NEW.price_list_id IS DISTINCT FROM OLD.price_list_id
    OR NEW.list_price IS DISTINCT FROM OLD.list_price
    OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
    OR NEW.discount_percent_entered IS DISTINCT FROM OLD.discount_percent_entered
    OR NEW.discount_reason IS DISTINCT FROM OLD.discount_reason
    OR NEW.discount_note IS DISTINCT FROM OLD.discount_note
    OR NEW.discount_basis IS DISTINCT FROM OLD.discount_basis
    OR NEW.discount_approval_request_id IS DISTINCT FROM OLD.discount_approval_request_id
    OR NEW.plan_template_id IS DISTINCT FROM OLD.plan_template_id
    OR NEW.plan_name IS DISTINCT FROM OLD.plan_name
    OR NEW.plan_price_change_percent IS DISTINCT FROM OLD.plan_price_change_percent
    OR NEW.plan_price_change_amount IS DISTINCT FROM OLD.plan_price_change_amount
    OR NEW.deposit_min_percent IS DISTINCT FROM OLD.deposit_min_percent
    OR NEW.plan_max_months IS DISTINCT FROM OLD.plan_max_months
    OR NEW.deposit_amount IS DISTINCT FROM OLD.deposit_amount
    OR NEW.months IS DISTINCT FROM OLD.months
    OR NEW.first_instalment_on IS DISTINCT FROM OLD.first_instalment_on
    OR NEW.contract_price_ngn IS DISTINCT FROM OLD.contract_price_ngn
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.contract_price IS DISTINCT FROM OLD.contract_price
    OR NEW.fx_rate IS DISTINCT FROM OLD.fx_rate
    OR NEW.fx_rate_source IS DISTINCT FROM OLD.fx_rate_source
    OR NEW.fx_rate_date IS DISTINCT FROM OLD.fx_rate_date
    OR NEW.import_job_id IS DISTINCT FROM OLD.import_job_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.activated_at IS NOT NULL AND NEW.activated_at IS DISTINCT FROM OLD.activated_at)
    OR (OLD.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at)
    OR (OLD.lapsed_at IS NOT NULL AND NEW.lapsed_at IS DISTINCT FROM OLD.lapsed_at)
  THEN
    RAISE EXCEPTION 'a subscription''s price, plan, buyer and unit never change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_flow';
  END IF;
  IF NEW.offer_valid_until IS DISTINCT FROM OLD.offer_valid_until
    OR NEW.offer_extended_at IS DISTINCT FROM OLD.offer_extended_at
    OR NEW.offer_extended_by_user_id IS DISTINCT FROM OLD.offer_extended_by_user_id
    OR NEW.offer_extension_reason IS DISTINCT FROM OLD.offer_extension_reason
  THEN
    IF NOT (was = 'offered' AND now_status = 'offered'
      AND NEW.offer_extended_at IS NOT NULL
      AND NEW.offer_extended_at IS DISTINCT FROM OLD.offer_extended_at
      AND NEW.offer_valid_until > OLD.offer_valid_until)
    THEN
      RAISE EXCEPTION 'an offer moves only forward, while offered, by an extension'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_flow';
    END IF;
  END IF;
  IF was = now_status
    OR (was = 'offered' AND now_status IN ('active', 'lapsed', 'cancelled'))
    OR (was = 'active' AND now_status IN ('completed', 'cancelled', 'defaulted'))
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a subscription cannot move from % to %', was, now_status
    USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_flow';
END;
$$;
--> statement-breakpoint
-- 0062's rule, with the import stamp fixed: an opening keeps the import it came with.
CREATE OR REPLACE FUNCTION receipts_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was text := OLD.status::text;
  now_status text := NEW.status::text;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.number IS DISTINCT FROM OLD.number
    OR NEW.received_on IS DISTINCT FROM OLD.received_on
    OR NEW.amount IS DISTINCT FROM OLD.amount
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.fx_rate IS DISTINCT FROM OLD.fx_rate
    OR NEW.fx_rate_source IS DISTINCT FROM OLD.fx_rate_source
    OR NEW.fx_rate_date IS DISTINCT FROM OLD.fx_rate_date
    OR NEW.amount_ngn IS DISTINCT FROM OLD.amount_ngn
    OR NEW.method IS DISTINCT FROM OLD.method
    OR NEW.collection_account_id IS DISTINCT FROM OLD.collection_account_id
    OR NEW.bank_reference IS DISTINCT FROM OLD.bank_reference
    OR NEW.note IS DISTINCT FROM OLD.note
    OR NEW.held_at IS DISTINCT FROM OLD.held_at
    OR NEW.held_rule_id IS DISTINCT FROM OLD.held_rule_id
    OR NEW.hold_reason IS DISTINCT FROM OLD.hold_reason
    OR NEW.request_key IS DISTINCT FROM OLD.request_key
    OR NEW.duplicate_of_receipt_id IS DISTINCT FROM OLD.duplicate_of_receipt_id
    OR NEW.recorded_by_user_id IS DISTINCT FROM OLD.recorded_by_user_id
    OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
    OR NEW.import_job_id IS DISTINCT FROM OLD.import_job_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.pdf_file_id IS NOT NULL AND NEW.pdf_file_id IS DISTINCT FROM OLD.pdf_file_id)
    OR (OLD.reversed_pdf_file_id IS NOT NULL
      AND NEW.reversed_pdf_file_id IS DISTINCT FROM OLD.reversed_pdf_file_id)
    OR (OLD.emailed_at IS NOT NULL AND NEW.emailed_at IS DISTINCT FROM OLD.emailed_at)
    OR (OLD.reversed_at IS NOT NULL AND NEW.reversed_at IS DISTINCT FROM OLD.reversed_at)
  THEN
    RAISE EXCEPTION 'a receipt never changes: reverse it and record it again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_flow';
  END IF;
  -- An opening position is no money received here: it is never reversed or held, only removed
  -- by its import's Undo.
  IF OLD.kind::text = 'opening' AND was <> now_status THEN
    RAISE EXCEPTION 'an opening position never changes status'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_flow';
  END IF;
  IF was <> now_status AND NOT (
    (was = 'recorded' AND now_status = 'reversed')
    OR (was = 'held' AND now_status IN ('recorded', 'reversed')))
  THEN
    RAISE EXCEPTION 'a receipt moves recorded → reversed or held → recorded | reversed, never back'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_flow';
  END IF;
  -- Clearing is the held → recorded move itself, once.
  IF (NEW.cleared_at IS DISTINCT FROM OLD.cleared_at
      OR NEW.cleared_by_user_id IS DISTINCT FROM OLD.cleared_by_user_id
      OR NEW.clear_note IS DISTINCT FROM OLD.clear_note
      OR NEW.no_other_clearer IS DISTINCT FROM OLD.no_other_clearer)
    AND NOT (was = 'held' AND now_status = 'recorded')
  THEN
    RAISE EXCEPTION 'held cash is cleared once, as it leaves the hold'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_flow';
  END IF;
  IF was = 'held' AND now_status = 'recorded' AND NEW.cleared_at IS NULL THEN
    RAISE EXCEPTION 'held cash leaves the hold only by being cleared'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_flow';
  END IF;
  -- Nothing goes out for held cash (spec: no PDF or email until cleared).
  IF now_status = 'held' AND (NEW.pdf_file_id IS NOT NULL OR NEW.emailed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'held cash has no receipt PDF or email until it is cleared'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- 0057's moves, plus an import's: an available or unreleased unit becomes subscribed when an open
-- imported subscription names it, during that import's commit (the sale already happened before
-- Vento Real Estate). Undo's
-- subscribed → available is already allowed.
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
  RAISE EXCEPTION 'a unit cannot move from % to %', was, now_status
    USING ERRCODE = 'check_violation', CONSTRAINT = 'units_status_moves';
END;
$$;
