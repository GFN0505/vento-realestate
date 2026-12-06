-- Vendors and statutory rules (Projects & site slice 4 PR 2, plan §4, decisions 0036 and 0005).
-- The app connects as the table owner, so triggers, not grants, keep these. Each raises
-- check_violation naming itself in CONSTRAINT (isGuardViolation tells them apart), and every
-- function pins its search_path, as 0035's do. 0040 added the file_purpose values in this same
-- transaction, so purposes are compared as text (Postgres refuses a new enum value used in the
-- transaction that added it); roles are compared as text for the same habit.

-- Contacts are master data (decision 0036): archived, never deleted, and never moved to another
-- organization or given another author.
CREATE FUNCTION contacts_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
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
CREATE TRIGGER contacts_never_deleted
  BEFORE UPDATE OR DELETE ON contacts
  FOR EACH ROW EXECUTE FUNCTION contacts_never_deleted();
--> statement-breakpoint
-- A vendor profile is the role's record: archived (per role), never deleted or moved to another
-- contact, so rates and POs that name the vendor keep meaning the same company.
CREATE FUNCTION vendor_profiles_never_deleted() RETURNS trigger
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
    RAISE EXCEPTION 'a vendor cannot be deleted or moved; archive it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_profiles_never_deleted';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vendor_profiles_never_deleted
  BEFORE UPDATE OR DELETE ON vendor_profiles
  FOR EACH ROW EXECUTE FUNCTION vendor_profiles_never_deleted();
--> statement-breakpoint
-- A role's table and the contact's roles agree (decision 0036): a vendor profile needs the
-- vendor or contractor role, and that role can't be taken away while the profile exists.
CREATE FUNCTION contacts_roles_kept() RETURNS trigger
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
  ELSIF NOT (NEW.roles::text[] && ARRAY['vendor', 'contractor'])
    AND EXISTS (SELECT 1 FROM vendor_profiles v
      WHERE v.organization_id = NEW.organization_id AND v.contact_id = NEW.id)
  THEN
    RAISE EXCEPTION 'a contact keeps the vendor or contractor role while it has a vendor profile'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'contacts_roles_kept';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER contacts_roles_kept
  BEFORE UPDATE OF roles ON contacts
  FOR EACH ROW EXECUTE FUNCTION contacts_roles_kept();
--> statement-breakpoint
CREATE TRIGGER contacts_roles_kept
  BEFORE INSERT ON vendor_profiles
  FOR EACH ROW EXECUTE FUNCTION contacts_roles_kept();
--> statement-breakpoint
-- Registrations are never edited: renewing adds a row, and a wrong one is removed with a reason
-- once (null → set). Nothing is deleted.
CREATE FUNCTION vendor_registrations_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.body IS DISTINCT FROM OLD.body
    OR NEW.body_other IS DISTINCT FROM OLD.body_other
    OR NEW.number IS DISTINCT FROM OLD.number
    OR NEW.expires_on IS DISTINCT FROM OLD.expires_on
    OR NEW.certificate_file_id IS DISTINCT FROM OLD.certificate_file_id
    OR NEW.added_by_user_id IS DISTINCT FROM OLD.added_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.removed_at IS NOT NULL AND (
      NEW.removed_at IS DISTINCT FROM OLD.removed_at
      OR NEW.removed_by_user_id IS DISTINCT FROM OLD.removed_by_user_id
      OR NEW.removed_reason IS DISTINCT FROM OLD.removed_reason))
  THEN
    RAISE EXCEPTION 'a registration is kept as added: add a renewal or remove it with a reason'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_registrations_append_only';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vendor_registrations_append_only
  BEFORE UPDATE OR DELETE ON vendor_registrations
  FOR EACH ROW EXECUTE FUNCTION vendor_registrations_append_only();
--> statement-breakpoint
-- The certificate is a vendor certificate upload, never a title document or a site photo.
CREATE FUNCTION vendor_registrations_purpose() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM files f
    WHERE f.organization_id = NEW.organization_id AND f.id = NEW.certificate_file_id
      AND f.purpose::text = 'vendor_certificate')
  THEN
    RAISE EXCEPTION 'a registration''s certificate must be a vendor certificate upload'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'vendor_registrations_purpose';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vendor_registrations_purpose
  BEFORE INSERT ON vendor_registrations
  FOR EACH ROW EXECUTE FUNCTION vendor_registrations_purpose();
--> statement-breakpoint
-- 0035's rule, extended for vendors: a rate is kept as entered, except that a typed supplier may
-- be linked to its vendor once (null → set: the seed relinks quotes whose names match). The link
-- never moves to another vendor or goes away.
CREATE OR REPLACE FUNCTION material_rates_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.material_id IS DISTINCT FROM OLD.material_id
    OR NEW.rate IS DISTINCT FROM OLD.rate
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.rate_on IS DISTINCT FROM OLD.rate_on
    OR NEW.source IS DISTINCT FROM OLD.source
    OR NEW.supplier_name IS DISTINCT FROM OLD.supplier_name
    OR (OLD.vendor_id IS NOT NULL AND NEW.vendor_id IS DISTINCT FROM OLD.vendor_id)
    OR NEW.note IS DISTINCT FROM OLD.note
    OR NEW.entered_by_user_id IS DISTINCT FROM OLD.entered_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a material rate is kept as entered: withdraw it instead'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'material_rates_append_only';
  END IF;
  -- A link made after the fact names the vendor the quote already named (any case), so a quote
  -- can't be moved onto another company's books. A contact that isn't this organization's is
  -- left to the composite foreign key, which refuses it after this trigger.
  IF OLD.vendor_id IS NULL AND NEW.vendor_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM contacts c
      WHERE c.organization_id = NEW.organization_id AND c.id = NEW.vendor_id
        AND lower(c.name) IS DISTINCT FROM lower(NEW.supplier_name))
  THEN
    RAISE EXCEPTION 'a quote links only to the vendor whose name it carries'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'material_rates_append_only';
  END IF;
  -- Withdrawal moves only null → set (withdraw) or set → null (restore): while withdrawn, who,
  -- when and why aren't rewritten.
  IF OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS NOT NULL
    AND (NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at
      OR NEW.withdrawn_by_user_id IS DISTINCT FROM OLD.withdrawn_by_user_id
      OR NEW.withdrawn_reason IS DISTINCT FROM OLD.withdrawn_reason)
  THEN
    RAISE EXCEPTION 'a withdrawn rate keeps its withdrawal: restore it first'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'material_rates_append_only';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- One code and jurisdiction has one rule on any day: [effective_from, effective_to) ranges never
-- overlap. The advisory lock queues two writers of the same code, so both can't pass the check.
CREATE FUNCTION statutory_rules_no_overlap() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended('statutory_rules:' || NEW.code || ':' || NEW.jurisdiction, 0));
  IF EXISTS (SELECT 1 FROM statutory_rules r
    WHERE r.code = NEW.code AND r.jurisdiction = NEW.jurisdiction AND r.id <> NEW.id
      AND daterange(r.effective_from, r.effective_to, '[)')
        && daterange(NEW.effective_from, NEW.effective_to, '[)'))
  THEN
    RAISE EXCEPTION 'statutory rule % for % overlaps another in time', NEW.code, NEW.jurisdiction
      USING ERRCODE = 'check_violation', CONSTRAINT = 'statutory_rules_no_overlap';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER statutory_rules_no_overlap
  BEFORE INSERT OR UPDATE OF code, jurisdiction, effective_from, effective_to ON statutory_rules
  FOR EACH ROW EXECUTE FUNCTION statutory_rules_no_overlap();
--> statement-breakpoint
-- A rule's value is history (documents issued under it keep their rate): only its verification
-- changes, and its end date is set once (null → a day, closing it before the next rule); an end
-- once set never moves, so a day's rule never changes after the fact. A new value is a new row
-- from a new date. Nothing is deleted.
CREATE FUNCTION statutory_rules_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE'
    OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.code IS DISTINCT FROM OLD.code
    OR NEW.jurisdiction IS DISTINCT FROM OLD.jurisdiction
    OR NEW.value IS DISTINCT FROM OLD.value
    OR NEW.unit IS DISTINCT FROM OLD.unit
    OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
    OR NEW.source IS DISTINCT FROM OLD.source
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.effective_to IS NOT NULL AND NEW.effective_to IS DISTINCT FROM OLD.effective_to)
  THEN
    RAISE EXCEPTION 'a statutory rule keeps its value: add a new rule from a new date'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'statutory_rules_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER statutory_rules_fixed
  BEFORE UPDATE OR DELETE ON statutory_rules
  FOR EACH ROW EXECUTE FUNCTION statutory_rules_fixed();
--> statement-breakpoint
-- TRUNCATE skips row triggers: refuse it on the rules (their own message) and, with 0029's
-- function, on the three organization tables.
CREATE FUNCTION statutory_rules_no_truncate() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'statutory rules cannot be truncated'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'statutory_rules_no_truncate';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER statutory_rules_no_truncate
  BEFORE TRUNCATE ON statutory_rules
  FOR EACH STATEMENT EXECUTE FUNCTION statutory_rules_no_truncate();
--> statement-breakpoint
CREATE TRIGGER contacts_no_truncate
  BEFORE TRUNCATE ON contacts
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER vendor_profiles_no_truncate
  BEFORE TRUNCATE ON vendor_profiles
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER vendor_registrations_no_truncate
  BEFORE TRUNCATE ON vendor_registrations
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
-- The first statutory rule (plan question 9): Nigeria's standard VAT rate. Unverified until
-- Finance checks it against the gazetted Nigeria Tax Act 2025; `projects.procurement` stays
-- internal until then. Idempotent: skipped when any rule for the code already covers that day
-- (the overlap guard runs before ON CONFLICT would).
INSERT INTO statutory_rules (code, jurisdiction, value, unit, effective_from, source)
SELECT 'vat.standard_rate', 'NG', 7.5000, 'percent', DATE '2026-01-01',
  'Nigeria Tax Act 2025, Chapter Six (VAT), charging section to be confirmed against the gazetted text'
WHERE NOT EXISTS (SELECT 1 FROM statutory_rules r
  WHERE r.code = 'vat.standard_rate' AND r.jurisdiction = 'NG'
    AND daterange(r.effective_from, r.effective_to, '[)') @> DATE '2026-01-01')
ON CONFLICT (code, jurisdiction, effective_from) DO NOTHING;
