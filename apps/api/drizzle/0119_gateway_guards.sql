-- Finance slice 11 (plan §3, decision 0061): a gateway account (the company's Paystack balance)
-- never pays money out and takes no receipt a person records. Each money-out table's guard now
-- asks for a bank account, with the words and DETAIL it already had, and a gateway's identity is
-- fixed. The app connects as the table owner, so triggers, not grants, keep these; every function
-- pins its search_path (0057's rule) and raises check_violation naming itself in CONSTRAINT.

-- Whether a collection account is a bank account (not a gateway). Null id or another
-- organization's id: false.
CREATE FUNCTION collection_account_is_bank(p_org uuid, p_id uuid) RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM collection_accounts a
    WHERE a.organization_id = p_org AND a.id = p_id AND a.kind::text = 'bank');
$$;
--> statement-breakpoint

-- collection_accounts_fixed (0062), extended: `kind` never changes, and a gateway's bank name,
-- account name, currency and Show on letters never change and it is never archived (Paystack
-- keeps it; nobody edits it). The service refuses first, in words; this is the backstop.
CREATE OR REPLACE FUNCTION collection_accounts_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a collection account stays with its company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'collection_accounts_fixed';
  END IF;
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'a collection account keeps its kind'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'collection_accounts_fixed',
        DETAIL = 'kind';
  END IF;
  IF OLD.kind::text = 'gateway' AND (
      NEW.bank_name IS DISTINCT FROM OLD.bank_name
      OR NEW.account_name IS DISTINCT FROM OLD.account_name
      OR NEW.currency IS DISTINCT FROM OLD.currency
      OR NEW.show_on_letters IS DISTINCT FROM OLD.show_on_letters
      OR NEW.archived_at IS DISTINCT FROM OLD.archived_at)
  THEN
    RAISE EXCEPTION 'Paystack keeps a gateway account: it is not edited or archived'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'collection_accounts_fixed',
        DETAIL = 'gateway';
  END IF;
  IF (NEW.account_number IS DISTINCT FROM OLD.account_number
      OR NEW.bank_code IS DISTINCT FROM OLD.bank_code
      OR NEW.currency IS DISTINCT FROM OLD.currency)
    AND EXISTS (SELECT 1 FROM receipts r
      WHERE r.organization_id = OLD.organization_id AND r.collection_account_id = OLD.id)
  THEN
    RAISE EXCEPTION 'a receipt names this account: its number, bank and currency are frozen'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'collection_accounts_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- bill_payments_payable (0111), with 0111's promised `kind = 'bank'`: a payment leaves a live
-- bank account, never a gateway (DETAIL account_unavailable, unchanged words).
CREATE OR REPLACE FUNCTION bill_payments_payable() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b record;
BEGIN
  SELECT v.status::text AS status, v.vendor_id INTO b FROM vendor_bills v
    WHERE v.organization_id = NEW.organization_id AND v.id = NEW.bill_id
    FOR SHARE;
  IF NOT FOUND OR b.status NOT IN ('approved', 'part_paid') THEN
    RAISE EXCEPTION 'only an approved or part-paid bill is paid'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_payable',
        DETAIL = 'bill_not_payable';
  END IF;
  IF b.vendor_id <> NEW.vendor_id THEN
    RAISE EXCEPTION 'a payment pays its bill''s vendor'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_payable',
        DETAIL = 'vendor';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM collection_accounts a
      WHERE a.organization_id = NEW.organization_id AND a.id = NEW.collection_account_id
        AND a.archived_at IS NULL)
    OR NOT collection_account_is_bank(NEW.organization_id, NEW.collection_account_id) THEN
    RAISE EXCEPTION 'a payment leaves a live bank account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_payments_payable',
        DETAIL = 'account_unavailable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- refund_payments_fit (0085's), with the gateway test beside account_archived: a refund is paid
-- back from a live bank account, never from the Paystack balance.
CREATE OR REPLACE FUNCTION refund_payments_fit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  refund_due numeric;
  paid_so_far numeric;
  ended_on date;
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
  SELECT greatest(e.ended_on, (e.created_at AT TIME ZONE 'Africa/Lagos')::date) INTO ended_on
    FROM refunds r
    JOIN subscription_endings e ON e.organization_id = r.organization_id AND e.id = r.ending_id
    WHERE r.organization_id = NEW.organization_id AND r.id = NEW.refund_id;
  SELECT a.archived_at INTO account_archived
    FROM collection_accounts a
    WHERE a.organization_id = NEW.organization_id AND a.id = NEW.collection_account_id;
  IF refund_due IS NULL
    OR ended_on IS NULL
    OR paid_so_far + NEW.amount > refund_due
    OR account_archived IS NOT NULL
    OR NOT collection_account_is_bank(NEW.organization_id, NEW.collection_account_id)
    OR NEW.paid_on > (now() AT TIME ZONE 'Africa/Lagos')::date
    OR NEW.paid_on < ended_on
  THEN
    RAISE EXCEPTION 'a refund payment fits what is still due, from a live account, on a day that fits'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'refund_payments_fit';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- Slice 10 §9's promise: a WHT remittance leaves a bank account, never a gateway.
CREATE FUNCTION wht_remittances_from_bank() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT collection_account_is_bank(NEW.organization_id, NEW.collection_account_id) THEN
    RAISE EXCEPTION 'a remittance leaves a bank account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'wht_remittances_from_bank',
        DETAIL = 'account_unavailable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER wht_remittances_from_bank
  BEFORE INSERT ON wht_remittances
  FOR EACH ROW EXECUTE FUNCTION wht_remittances_from_bank();
--> statement-breakpoint

-- No receipt lands in a gateway until slice 12 replaces this with "only Paystack's own receipts"
-- (plan §12's obligation). People record receipts into bank accounts only; an opening line
-- ("Paid before Vento Real Estate") names no account and passes.
CREATE FUNCTION receipts_into_gateway() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.collection_account_id IS NOT NULL
    AND NOT collection_account_is_bank(NEW.organization_id, NEW.collection_account_id) THEN
    RAISE EXCEPTION 'a receipt goes into a bank account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'receipts_into_gateway',
        DETAIL = 'account_unavailable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER receipts_into_gateway
  BEFORE INSERT ON receipts
  FOR EACH ROW EXECUTE FUNCTION receipts_into_gateway();
