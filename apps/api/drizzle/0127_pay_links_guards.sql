-- Finance slice 12 PR 2 (plan §3 "0127"; decision 0090): the guards on card payment links and
-- checkouts. As 0121 and 0125: the app connects as the table owner, so triggers, not grants, keep
-- these; every function pins its search_path (0057's rule) and raises check_violation naming
-- itself in CONSTRAINT, with DETAIL saying which rule. The services check first under the same
-- locks, so these only stop a raw write or a forgotten path. Both tables are new and empty.

-- 1. payment_links_kept: a link is the sale's for good. Its token changes only by the data key's
--    rotation, which re-seals the same token: the ciphertext and its key id change together, the
--    hash never. A link is never deleted (a checkout and the documents that printed it name it).
CREATE FUNCTION payment_links_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_free text[] := ARRAY['token_ciphertext', 'token_key_id', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a payment link is kept: it is never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_links_kept', DETAIL = 'delete';
  END IF;
  IF (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free)
    OR ((NEW.token_ciphertext IS DISTINCT FROM OLD.token_ciphertext)
      <> (NEW.token_key_id IS DISTINCT FROM OLD.token_key_id))
  THEN
    RAISE EXCEPTION 'a payment link changes only by re-sealing its token under a new key'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_links_kept', DETAIL = 'update';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payment_links_kept
  BEFORE UPDATE OR DELETE ON payment_links
  FOR EACH ROW EXECUTE FUNCTION payment_links_kept();
--> statement-breakpoint
CREATE TRIGGER payment_links_no_truncate
  BEFORE TRUNCATE ON payment_links
  FOR EACH STATEMENT EXECUTE FUNCTION paystack_no_truncate();
--> statement-breakpoint

-- 2. paystack_checkouts_flow: open → paid | expired | failed, and expired → paid only when the
--    checkout's own paystack_transactions row exists (a payment confirmed after expiry); paid and
--    failed are final. While open, only the
--    sweep's bookkeeping moves (attempts up, the next check, Paystack's words); what was asked
--    (the amount, our reference, the sale, the link, the connection, the deadline) never changes.
--    A checkout is never deleted: its reference is what a late payment settles by.
CREATE FUNCTION paystack_checkouts_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_free text[] := ARRAY['status', 'attempts', 'next_check_at', 'provider_message', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a checkout is kept: it is never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_checkouts_flow', DETAIL = 'delete';
  END IF;
  IF (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free) THEN
    RAISE EXCEPTION 'what a checkout asked for never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_checkouts_flow', DETAIL = 'fixed';
  END IF;
  -- A payment Paystack confirms after expiry settles; the checkout then says paid, but only
  -- once its own transaction exists (the settling transaction writes it first). failed and paid
  -- stay final: a failed checkout never reached Paystack.
  IF OLD.status::text = 'expired' AND NEW.status::text = 'paid' THEN
    IF NOT EXISTS (SELECT 1 FROM paystack_transactions t
      WHERE t.organization_id = NEW.organization_id AND t.checkout_id = NEW.id)
    THEN
      RAISE EXCEPTION 'an expired checkout becomes paid only with its transaction'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_checkouts_flow',
          DETAIL = 'paid_without_transaction';
    END IF;
    IF NEW.next_check_at IS NOT NULL OR NEW.attempts <> OLD.attempts THEN
      RAISE EXCEPTION 'a checkout paid after expiry is not checked again'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_checkouts_flow',
          DETAIL = 'final';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status::text <> 'open' THEN
    RAISE EXCEPTION 'a paid, expired or failed checkout is final'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_checkouts_flow', DETAIL = 'final';
  END IF;
  IF NEW.attempts < OLD.attempts THEN
    RAISE EXCEPTION 'a checkout''s checks only grow'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_checkouts_flow', DETAIL = 'attempts';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_checkouts_flow
  BEFORE UPDATE OR DELETE ON paystack_checkouts
  FOR EACH ROW EXECUTE FUNCTION paystack_checkouts_flow();
--> statement-breakpoint
CREATE TRIGGER paystack_checkouts_no_truncate
  BEFORE TRUNCATE ON paystack_checkouts
  FOR EACH STATEMENT EXECUTE FUNCTION paystack_no_truncate();
--> statement-breakpoint

-- 3. A Paystack transaction through a checkout settles on the checkout's own sale's company and
--    lineage: the composite FK holds the company; this holds the Paystack account and mode, so
--    a payment verified on one account can never claim another account's checkout.
CREATE FUNCTION paystack_transactions_checkout() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.checkout_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM paystack_checkouts c
    WHERE c.organization_id = NEW.organization_id AND c.id = NEW.checkout_id
      AND c.entity_id = NEW.entity_id AND c.account_ref = NEW.account_ref AND c.mode = NEW.mode
      AND c.reference = NEW.reference)
  THEN
    RAISE EXCEPTION 'a transaction names only the checkout its own reference started'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_transactions_checkout',
        DETAIL = 'checkout';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_transactions_checkout
  BEFORE INSERT ON paystack_transactions
  FOR EACH ROW EXECUTE FUNCTION paystack_transactions_checkout();
--> statement-breakpoint

-- 4. virtual_accounts_flow (0123) re-created: an active account may also record when Finance last
--    asked Paystack to requery it (0126's requeried_at), and that time only moves forward. Every
--    other rule is 0123's, unchanged.
CREATE OR REPLACE FUNCTION virtual_accounts_flow() RETURNS trigger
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

  -- 0127: when Finance last asked Paystack to requery (Check for a missed transfer) only moves on.
  IF NEW.requeried_at IS DISTINCT FROM OLD.requeried_at
    AND (NEW.requeried_at IS NULL OR (OLD.requeried_at IS NOT NULL
      AND NEW.requeried_at <= OLD.requeried_at))
  THEN
    RAISE EXCEPTION 'a virtual account''s last requery only moves forward'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'virtual_accounts_flow',
        DETAIL = 'requeried_at';
  END IF;

  IF OLD.status::text = 'retired' THEN
    RAISE EXCEPTION 'a retired virtual account never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'virtual_accounts_flow',
        DETAIL = 'retired';
  END IF;

  IF OLD.status::text = 'active' THEN
    -- Only retiring it: the account buyers were given stays exactly as it was.
    v_free := ARRAY['updated_at', 'status', 'retired_at', 'retired_reason', 'requeried_at'];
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
