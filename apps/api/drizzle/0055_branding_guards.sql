-- Branding and the price sheet link (Sales slice 3, plan §3). The app connects as the table owner,
-- so triggers, not grants, keep these. Each raises check_violation naming itself in CONSTRAINT
-- (isGuardViolation tells them apart), and every function pins its search_path, as 0053's do.

-- The organization's row is never deleted (outputs fall back to it); a company's row may be:
-- that is how a company goes back to "Same as" the organization.
CREATE FUNCTION brandings_organization_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.entity_id IS NULL THEN
    RAISE EXCEPTION 'the organization''s branding is changed, never removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'brandings_organization_kept';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER brandings_organization_kept
  BEFORE DELETE ON brandings
  FOR EACH ROW EXECUTE FUNCTION brandings_organization_kept();
--> statement-breakpoint
-- A row stays the brand of the organization or company it was made for.
CREATE FUNCTION brandings_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a branding row cannot move to another organization or company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'brandings_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER brandings_fixed
  BEFORE UPDATE ON brandings
  FOR EACH ROW EXECUTE FUNCTION brandings_fixed();
--> statement-breakpoint
-- The logo is a kept brand logo upload: never a KYC scan or a title document, which the public
-- page's logo route would otherwise serve to anyone with the link.
CREATE FUNCTION brandings_logo_purpose() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.logo_file_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM files f
    WHERE f.organization_id = NEW.organization_id AND f.id = NEW.logo_file_id
      AND f.purpose::text = 'brand_logo' AND f.attached_at IS NOT NULL)
  THEN
    RAISE EXCEPTION 'a logo must be a kept brand logo upload'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'brandings_logo_purpose';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER brandings_logo_purpose
  BEFORE INSERT OR UPDATE OF logo_file_id ON brandings
  FOR EACH ROW EXECUTE FUNCTION brandings_logo_purpose();
--> statement-breakpoint
-- A link is history: who shared what, when it was turned off and why.
CREATE FUNCTION price_sheet_links_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'a price sheet link is turned off, never removed'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'price_sheet_links_never_deleted';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER price_sheet_links_never_deleted
  BEFORE DELETE ON price_sheet_links
  FOR EACH ROW EXECUTE FUNCTION price_sheet_links_never_deleted();
--> statement-breakpoint
-- The token and what it opens never change: a new address is a new row.
CREATE FUNCTION price_sheet_links_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
    OR NEW.token_sealed IS DISTINCT FROM OLD.token_sealed
    OR NEW.token_key_id IS DISTINCT FROM OLD.token_key_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a price sheet link''s token and project are fixed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'price_sheet_links_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER price_sheet_links_fixed
  BEFORE UPDATE ON price_sheet_links
  FOR EACH ROW EXECUTE FUNCTION price_sheet_links_fixed();
--> statement-breakpoint
-- Turned off once, for good. The one way back is Undo: a link a person turned off, within 15
-- minutes, while no newer link exists for its project (spec: "Creating again … the old one
-- stays dead").
CREATE FUNCTION price_sheet_links_turn_off() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.turned_off_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.turned_off_at IS NULL THEN
    IF OLD.turned_off_reason::text = 'person'
      AND OLD.turned_off_at > now() - interval '15 minutes'
      AND NEW.turned_off_by_user_id IS NULL AND NEW.turned_off_reason IS NULL
      AND NOT EXISTS (SELECT 1 FROM price_sheet_links n
        WHERE n.organization_id = OLD.organization_id AND n.project_id = OLD.project_id
          AND n.id <> OLD.id AND n.created_at > OLD.created_at)
    THEN
      RETURN NEW;
    END IF;
  ELSIF NEW.turned_off_at IS NOT DISTINCT FROM OLD.turned_off_at
    AND NEW.turned_off_by_user_id IS NOT DISTINCT FROM OLD.turned_off_by_user_id
    AND NEW.turned_off_reason IS NOT DISTINCT FROM OLD.turned_off_reason
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a turned-off price sheet link stays off (Undo only within 15 minutes)'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'price_sheet_links_turn_off';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER price_sheet_links_turn_off
  BEFORE UPDATE ON price_sheet_links
  FOR EACH ROW EXECUTE FUNCTION price_sheet_links_turn_off();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too.
CREATE FUNCTION branding_no_truncate() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'branding and share links cannot be truncated'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'branding_no_truncate';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER brandings_no_truncate BEFORE TRUNCATE ON brandings
  FOR EACH STATEMENT EXECUTE FUNCTION branding_no_truncate();
--> statement-breakpoint
CREATE TRIGGER price_sheet_links_no_truncate BEFORE TRUNCATE ON price_sheet_links
  FOR EACH STATEMENT EXECUTE FUNCTION branding_no_truncate();
--> statement-breakpoint
-- A logo's measured size is part of the checked file: it never changes once ready.
CREATE FUNCTION files_image_size_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.status = 'ready' AND (NEW.image_width IS DISTINCT FROM OLD.image_width
    OR NEW.image_height IS DISTINCT FROM OLD.image_height)
  THEN
    RAISE EXCEPTION 'a checked file''s image size cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'files_image_size_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER files_image_size_fixed
  BEFORE UPDATE OF image_width, image_height ON files
  FOR EACH ROW EXECUTE FUNCTION files_image_size_fixed();
