-- Sales slice 4 PR 3 fixes: the guards for Accept's kept copies and the review/Accept details.
-- - files_ready_fixed (0066's, replaced): a `copying` row only settles to `ready` and a review file
--   can't be released while a copy of it is unsettled (files_copy_settles).
-- - files_copy_source: a copy names a file held for review of the same organization.
-- - sales_application_details_fixed (0068's, replaced): the scans leave the details only on Accept
--   (erasure deletes the row); the ID number is cleared only on Accept.
-- - sales_applications_erased_clean: deferred to commit, an erased application has no details.

CREATE OR REPLACE FUNCTION files_ready_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  held boolean := OLD.purpose::text = 'application_document';
BEGIN
  -- Accept's kept copy (0069): what it copies never changes; `copying` is written only on insert
  -- and only settles to `ready`, with the type, hash and size it was recorded with.
  IF NEW.copied_from_file_id IS DISTINCT FROM OLD.copied_from_file_id
    OR (NEW.status::text = 'copying' AND OLD.status::text <> 'copying')
    OR (OLD.status::text = 'copying' AND (
      NEW.status::text NOT IN ('copying', 'ready')
      OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
      OR NEW.content_type IS DISTINCT FROM OLD.content_type
      OR NEW.sha256 IS DISTINCT FROM OLD.sha256
      OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
    ))
    -- A file held for review stays until its kept copy is made (never release a scan not kept).
    OR (held AND NEW.status::text = 'deleting' AND OLD.status::text <> 'deleting'
      AND EXISTS (SELECT 1 FROM files c
        WHERE c.organization_id = NEW.organization_id AND c.copied_from_file_id = NEW.id
          AND c.status::text = 'copying'))
  THEN
    RAISE EXCEPTION 'a kept copy settles once, and its file stays until it has'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'files_copy_settles';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.purpose IS DISTINCT FROM OLD.purpose
    OR NEW.uploaded_by_user_id IS DISTINCT FROM OLD.uploaded_by_user_id
    OR (NEW.object_key IS DISTINCT FROM OLD.object_key AND NOT (
      OLD.attached_at IS NULL AND NEW.attached_at IS NOT NULL
      AND OLD.object_key LIKE 'incoming/%' AND NEW.object_key LIKE 'kept/%'
    ))
    OR (OLD.status::text = 'ready' AND (
      NEW.status::text NOT IN ('ready', 'deleting')
      OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
      OR NEW.content_type IS DISTINCT FROM OLD.content_type
      OR NEW.sha256 IS DISTINCT FROM OLD.sha256
      OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
    ))
    OR (OLD.status::text = 'rejected' AND NEW.status::text NOT IN ('rejected', 'deleting'))
    OR (OLD.status::text = 'deleting' AND NEW.status IS DISTINCT FROM OLD.status)
    OR (NEW.status::text = 'deleting' AND NEW.attached_at IS NOT NULL AND NOT held)
    -- Released only once no application's details point at it (review L2), so the sweep never
    -- removes an object a waiting application still shows.
    OR (held AND NEW.status::text = 'deleting' AND OLD.status::text <> 'deleting'
      AND EXISTS (SELECT 1 FROM sales_application_details d
        WHERE d.organization_id = NEW.organization_id
          AND (d.id_scan_file_id = NEW.id OR d.cac_file_id = NEW.id)))
    OR (OLD.attached_at IS NOT NULL AND NEW.attached_at IS DISTINCT FROM OLD.attached_at)
    OR (OLD.incoming_deleted_at IS NOT NULL
      AND NEW.incoming_deleted_at IS DISTINCT FROM OLD.incoming_deleted_at)
  THEN
    RAISE EXCEPTION 'a checked file cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'files_ready_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION files_copy_source() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.copied_from_file_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM files s
    WHERE s.organization_id = NEW.organization_id AND s.id = NEW.copied_from_file_id
      AND s.purpose::text = 'application_document' AND s.status::text = 'ready'
      AND s.attached_at IS NOT NULL)
  THEN
    RAISE EXCEPTION 'a kept copy is of a file held for review'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'files_copy_source';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER files_copy_source BEFORE INSERT ON files
  FOR EACH ROW EXECUTE FUNCTION files_copy_source();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sales_application_details_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  app_status text;
BEGIN
  IF (NEW.*) IS NOT DISTINCT FROM (OLD.*) THEN
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.application_id IS DISTINCT FROM OLD.application_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.name IS DISTINCT FROM OLD.name
    OR NEW.phone IS DISTINCT FROM OLD.phone
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.country IS DISTINCT FROM OLD.country
    OR NEW.address IS DISTINCT FROM OLD.address
    OR NEW.rc_number IS DISTINCT FROM OLD.rc_number
    OR NEW.director_name IS DISTINCT FROM OLD.director_name
    OR NEW.id_type IS DISTINCT FROM OLD.id_type
    OR NEW.id_issuing_country IS DISTINCT FROM OLD.id_issuing_country
    OR NEW.id_expires_on IS DISTINCT FROM OLD.id_expires_on
    OR NEW.id_number_last4 IS DISTINCT FROM OLD.id_number_last4
    OR NEW.occupation IS DISTINCT FROM OLD.occupation
    OR NEW.source_of_funds IS DISTINCT FROM OLD.source_of_funds
    OR NEW.source_of_funds_note IS DISTINCT FROM OLD.source_of_funds_note
    OR NEW.pep IS DISTINCT FROM OLD.pep
    OR NEW.pep_note IS DISTINCT FROM OLD.pep_note
    OR NEW.answers IS DISTINCT FROM OLD.answers
    OR NEW.interest_unit_id IS DISTINCT FROM OLD.interest_unit_id
    OR NEW.interest_unit_type_id IS DISTINCT FROM OLD.interest_unit_type_id
    OR NEW.interest_plan_template_id IS DISTINCT FROM OLD.interest_plan_template_id
    OR NEW.declaration_name IS DISTINCT FROM OLD.declaration_name
    OR NEW.declared_at IS DISTINCT FROM OLD.declared_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    -- A released file stays released.
    OR (NEW.id_scan_file_id IS DISTINCT FROM OLD.id_scan_file_id AND NEW.id_scan_file_id IS NOT NULL)
    OR (NEW.cac_file_id IS DISTINCT FROM OLD.cac_file_id AND NEW.cac_file_id IS NOT NULL)
    -- A cleared number never comes back.
    OR (OLD.id_number_hash IS NULL AND NEW.id_number_hash IS NOT NULL)
  THEN
    RAISE EXCEPTION 'what an applicant typed never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_application_details_fixed';
  END IF;
  -- The scans leave the details only on Accept (they become kept KYC files); erasure deletes the
  -- whole row instead.
  IF NEW.id_scan_file_id IS DISTINCT FROM OLD.id_scan_file_id
    OR NEW.cac_file_id IS DISTINCT FROM OLD.cac_file_id
  THEN
    SELECT a.status::text INTO app_status FROM sales_applications a
      WHERE a.organization_id = NEW.organization_id AND a.id = NEW.application_id;
    IF app_status IS DISTINCT FROM 'accepted' THEN
      RAISE EXCEPTION 'the scans leave an application only when it is accepted'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_application_details_fixed';
    END IF;
  END IF;
  IF NEW.id_number_ciphertext IS DISTINCT FROM OLD.id_number_ciphertext
    OR NEW.id_number_key_id IS DISTINCT FROM OLD.id_number_key_id
    OR NEW.id_number_hash IS DISTINCT FROM OLD.id_number_hash
  THEN
    SELECT a.status::text INTO app_status FROM sales_applications a
      WHERE a.organization_id = NEW.organization_id AND a.id = NEW.application_id;
    -- Cleared on Accept, or re-sealed (rotation) while the application still holds it.
    IF NOT ((NEW.id_number_hash IS NULL AND app_status = 'accepted')
      OR (NEW.id_number_hash IS NOT NULL AND app_status IN ('submitted', 'declined')))
    THEN
      RAISE EXCEPTION 'the sealed ID number is cleared on Accept or re-sealed while it is held'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_application_details_fixed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION sales_applications_erased_clean() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.erased_at IS NOT NULL AND EXISTS (SELECT 1 FROM sales_application_details d
    WHERE d.organization_id = NEW.organization_id AND d.application_id = NEW.id)
  THEN
    RAISE EXCEPTION 'an erased application keeps none of its details'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_applications_erased_clean';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sales_applications_erased_clean
  AFTER UPDATE OF erased_at ON sales_applications
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION sales_applications_erased_clean();
