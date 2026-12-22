-- Buyers and KYC (Sales & CRM slice 2, plan §3, decision 0041). The app connects as the table
-- owner, so triggers, not grants, keep these. Each raises check_violation naming itself in
-- CONSTRAINT (isGuardViolation tells them apart), and every function pins its search_path, as
-- 0047's do. 0049 added the `buyer` role and the `kyc_document` purpose in this same transaction,
-- so roles and purposes are compared as text (Postgres refuses a new enum value used in the
-- transaction that added it); statuses are compared as text for the same habit.

-- A buyer profile is the role's record: archived, never deleted or moved to another contact, so
-- KYC and (from slice 3) sales that name the buyer keep meaning the same person.
CREATE FUNCTION buyer_profiles_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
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
CREATE TRIGGER buyer_profiles_never_deleted
  BEFORE UPDATE OR DELETE ON buyer_profiles
  FOR EACH ROW EXECUTE FUNCTION buyer_profiles_never_deleted();
--> statement-breakpoint
-- A KYC record is AML evidence (MLPPA 2022): kept while the buyer exists and after, never deleted
-- or moved. Only the future erasure command (decision 0041) clears its values.
CREATE FUNCTION buyer_kyc_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a KYC record cannot be deleted or moved'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'buyer_kyc_never_deleted';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER buyer_kyc_never_deleted
  BEFORE UPDATE OR DELETE ON buyer_kyc
  FOR EACH ROW EXECUTE FUNCTION buyer_kyc_never_deleted();
--> statement-breakpoint
-- A data key is kept (decision 0041): deleting one makes every ID under it unreadable, which only
-- Vento does when an organization's data is erased, outside the app. Its wrapped bytes change only
-- with the KEK they're wrapped under (a rewrap), and it moves only from active to retired.
CREATE FUNCTION organization_data_keys_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.purpose IS DISTINCT FROM OLD.purpose
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (NEW.wrapped_key IS DISTINCT FROM OLD.wrapped_key) <> (NEW.kek_id IS DISTINCT FROM OLD.kek_id)
    OR (OLD.status::text = 'retired' AND NEW.status::text <> 'retired')
    OR (OLD.retired_at IS NOT NULL AND NEW.retired_at IS DISTINCT FROM OLD.retired_at)
  THEN
    RAISE EXCEPTION 'a data key is kept: only rewrapped under a new KEK, or retired'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'organization_data_keys_kept';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER organization_data_keys_kept
  BEFORE UPDATE OR DELETE ON organization_data_keys
  FOR EACH ROW EXECUTE FUNCTION organization_data_keys_kept();
--> statement-breakpoint
-- 0041's rule, extended for buyers: a role's table and the contact's roles agree. A buyer profile
-- needs the buyer role, and that role can't be taken away while the profile exists. The vendor
-- branch is unchanged.
CREATE OR REPLACE FUNCTION contacts_roles_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  held text[];
BEGIN
  IF TG_TABLE_NAME = 'vendor_profiles' THEN
    SELECT c.roles::text[] INTO held FROM contacts c
      WHERE c.organization_id = NEW.organization_id AND c.id = NEW.contact_id;
    IF NOT coalesce(held && ARRAY['vendor', 'contractor'], false) THEN
      RAISE EXCEPTION 'a vendor profile needs a contact with the vendor or contractor role'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contacts_roles_kept';
    END IF;
  ELSIF TG_TABLE_NAME = 'buyer_profiles' THEN
    SELECT c.roles::text[] INTO held FROM contacts c
      WHERE c.organization_id = NEW.organization_id AND c.id = NEW.contact_id;
    IF NOT coalesce('buyer' = ANY(held), false) THEN
      RAISE EXCEPTION 'a buyer profile needs a contact with the buyer role'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contacts_roles_kept';
    END IF;
  ELSE
    IF NOT (NEW.roles::text[] && ARRAY['vendor', 'contractor'])
      AND EXISTS (SELECT 1 FROM vendor_profiles v
        WHERE v.organization_id = NEW.organization_id AND v.contact_id = NEW.id)
    THEN
      RAISE EXCEPTION 'a contact keeps the vendor or contractor role while it has a vendor profile'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contacts_roles_kept';
    END IF;
    IF NOT ('buyer' = ANY(NEW.roles::text[]))
      AND EXISTS (SELECT 1 FROM buyer_profiles b
        WHERE b.organization_id = NEW.organization_id AND b.contact_id = NEW.id)
    THEN
      RAISE EXCEPTION 'a contact keeps the buyer role while it has a buyer profile'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contacts_roles_kept';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER contacts_roles_kept
  BEFORE INSERT ON buyer_profiles
  FOR EACH ROW EXECUTE FUNCTION contacts_roles_kept();
--> statement-breakpoint
-- A buyer can always be reached and placed (plan §2): a contact with a buyer profile keeps a
-- phone and a country of residence.
CREATE FUNCTION contacts_buyer_identity() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  ok boolean;
BEGIN
  IF TG_TABLE_NAME = 'buyer_profiles' THEN
    SELECT c.phone IS NOT NULL AND c.country IS NOT NULL INTO ok FROM contacts c
      WHERE c.organization_id = NEW.organization_id AND c.id = NEW.contact_id;
    IF NOT coalesce(ok, false) THEN
      RAISE EXCEPTION 'a buyer needs a phone and a country of residence'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'contacts_buyer_identity';
    END IF;
  ELSIF (NEW.phone IS NULL OR NEW.country IS NULL)
    AND EXISTS (SELECT 1 FROM buyer_profiles b
      WHERE b.organization_id = NEW.organization_id AND b.contact_id = NEW.id)
  THEN
    RAISE EXCEPTION 'a buyer keeps a phone and a country of residence'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contacts_buyer_identity';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER contacts_buyer_identity
  BEFORE UPDATE OF phone, country ON contacts
  FOR EACH ROW EXECUTE FUNCTION contacts_buyer_identity();
--> statement-breakpoint
CREATE TRIGGER contacts_buyer_identity
  BEFORE INSERT ON buyer_profiles
  FOR EACH ROW EXECUTE FUNCTION contacts_buyer_identity();
--> statement-breakpoint
-- KYC documents are evidence: never edited or deleted. A replaced one is marked once (null → set)
-- and stays in the history.
CREATE FUNCTION buyer_kyc_documents_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.file_id IS DISTINCT FROM OLD.file_id
    OR NEW.added_by_user_id IS DISTINCT FROM OLD.added_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.replaced_at IS NOT NULL AND (
      NEW.replaced_at IS DISTINCT FROM OLD.replaced_at
      OR NEW.replaced_by_user_id IS DISTINCT FROM OLD.replaced_by_user_id))
  THEN
    RAISE EXCEPTION 'a KYC document is kept as added: replace it with a new one'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'buyer_kyc_documents_append_only';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER buyer_kyc_documents_append_only
  BEFORE UPDATE OR DELETE ON buyer_kyc_documents
  FOR EACH ROW EXECUTE FUNCTION buyer_kyc_documents_append_only();
--> statement-breakpoint
-- The file is a KYC document upload, never a title document or a site photo.
CREATE FUNCTION buyer_kyc_documents_purpose() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM files f
    WHERE f.organization_id = NEW.organization_id AND f.id = NEW.file_id
      AND f.purpose::text = 'kyc_document')
  THEN
    RAISE EXCEPTION 'a KYC document must be a KYC document upload'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'buyer_kyc_documents_purpose';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER buyer_kyc_documents_purpose
  BEFORE INSERT ON buyer_kyc_documents
  FOR EACH ROW EXECUTE FUNCTION buyer_kyc_documents_purpose();
--> statement-breakpoint
-- Each verify and flag is a row for good: the AML evidence trail.
CREATE FUNCTION buyer_kyc_reviews_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'a KYC review is never changed or removed'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'buyer_kyc_reviews_append_only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER buyer_kyc_reviews_append_only
  BEFORE UPDATE OR DELETE ON buyer_kyc_reviews
  FOR EACH ROW EXECUTE FUNCTION buyer_kyc_reviews_append_only();
--> statement-breakpoint
-- KYC moves only as plan §2's machine allows: created not collected; a complete save makes it
-- pending; pending or flagged is verified; pending or verified is flagged; a save sends verified
-- back to pending. Nothing returns to not collected (only the future erasure command will).
CREATE FUNCTION buyer_kyc_status_moves() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  move text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text <> 'not_collected' THEN
      RAISE EXCEPTION 'a KYC record starts as not collected'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'buyer_kyc_status_moves';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status::text = OLD.status::text THEN
    RETURN NEW;
  END IF;
  move := OLD.status::text || '>' || NEW.status::text;
  IF move NOT IN ('not_collected>pending', 'pending>verified', 'pending>flagged',
    'flagged>verified', 'verified>pending', 'verified>flagged')
  THEN
    RAISE EXCEPTION 'KYC cannot move from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'buyer_kyc_status_moves';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER buyer_kyc_status_moves
  BEFORE INSERT OR UPDATE OF status ON buyer_kyc
  FOR EACH ROW EXECUTE FUNCTION buyer_kyc_status_moves();
--> statement-breakpoint
-- TRUNCATE skips row triggers: refuse it on the five new tables with 0029's function.
CREATE TRIGGER buyer_profiles_no_truncate
  BEFORE TRUNCATE ON buyer_profiles
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER buyer_kyc_no_truncate
  BEFORE TRUNCATE ON buyer_kyc
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER buyer_kyc_documents_no_truncate
  BEFORE TRUNCATE ON buyer_kyc_documents
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER buyer_kyc_reviews_no_truncate
  BEFORE TRUNCATE ON buyer_kyc_reviews
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER organization_data_keys_no_truncate
  BEFORE TRUNCATE ON organization_data_keys
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
-- The source-of-funds threshold (plan §6, question 5). The MLPPA 2022 leaves customer due
-- diligence thresholds to regulations, so this is a starting point, unverified until compliance
-- confirms it against current SCUML regulations; until then source of funds is asked on every
-- verification, and `sales` stays internal. Idempotent: skipped when any rule for the code
-- already covers that day (the overlap guard runs before ON CONFLICT would).
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'aml.source_of_funds_threshold', 'NG', 5000000.0000, 'naira', DATE '2026-01-01',
  'Money Laundering (Prevention and Prohibition) Act 2022 (Act No. 14 of 2022) leaves customer due diligence thresholds to regulations; starting point ₦5,000,000 (the individual cash limit commonly cited from the Act), to be confirmed by compliance against current SCUML regulations'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'aml.source_of_funds_threshold' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2026-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
