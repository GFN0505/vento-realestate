-- Sales slice 4 PR 3: the guards for review, Accept and erasure (0066's functions, replaced).
-- - An erased application never moves again: a submission erased after 90 days without a review
--   stays `submitted` (owner, 14 Dec 2026) and can be neither accepted nor declined.
-- - Key rotation re-seals an ID number on any application that still holds one: waiting for
--   review or declined and not yet erased (0047: rotation covers every sealed copy).
-- - An applicant's details are deleted by erasure: declined, or submitted and never reviewed.
-- - Why an application was erased is written with the erasure and never changes.

CREATE OR REPLACE FUNCTION sales_applications_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.number IS DISTINCT FROM OLD.number
    OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
    OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    OR NEW.sent_by_user_id IS DISTINCT FROM OLD.sent_by_user_id
    OR NEW.prefill_unit_id IS DISTINCT FROM OLD.prefill_unit_id
    OR NEW.prefill_unit_type_id IS DISTINCT FROM OLD.prefill_unit_type_id
    OR NEW.prefill_plan_template_id IS DISTINCT FROM OLD.prefill_plan_template_id
    OR NEW.replaces_application_id IS DISTINCT FROM OLD.replaces_application_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.version < OLD.version
    OR (OLD.form_snapshot IS NOT NULL AND NEW.form_snapshot IS DISTINCT FROM OLD.form_snapshot)
    OR (OLD.opened_at IS NOT NULL AND NEW.opened_at IS DISTINCT FROM OLD.opened_at)
    OR NEW.refused_submits < OLD.refused_submits
    OR (OLD.submitted_at IS NOT NULL AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at)
    OR (OLD.decided_at IS NOT NULL AND NEW.decided_at IS DISTINCT FROM OLD.decided_at)
    OR (OLD.decided_by_user_id IS NOT NULL
      AND NEW.decided_by_user_id IS DISTINCT FROM OLD.decided_by_user_id)
    OR (OLD.decline_reason IS NOT NULL AND NEW.decline_reason IS DISTINCT FROM OLD.decline_reason)
    OR (OLD.contact_id IS NOT NULL AND NEW.contact_id IS DISTINCT FROM OLD.contact_id)
    OR (OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at)
    OR (OLD.withdrawn_reason IS NOT NULL
      AND NEW.withdrawn_reason IS DISTINCT FROM OLD.withdrawn_reason)
    OR (OLD.withdrawn_by_user_id IS NOT NULL
      AND NEW.withdrawn_by_user_id IS DISTINCT FROM OLD.withdrawn_by_user_id)
    OR (OLD.erased_at IS NOT NULL AND NEW.erased_at IS DISTINCT FROM OLD.erased_at)
    OR (OLD.erased_reason IS NOT NULL AND NEW.erased_reason IS DISTINCT FROM OLD.erased_reason)
    -- The note is written with the decision and then only erased (review L4).
    OR (OLD.decided_at IS NOT NULL AND NEW.decline_note IS DISTINCT FROM OLD.decline_note
      AND NOT (NEW.decline_note IS NULL AND NEW.erased_at IS NOT NULL))
  THEN
    RAISE EXCEPTION 'an application''s link, its decisions and what it was answered under never change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_applications_fixed';
  END IF;
  -- The prefill and the decline note leave only by erasure (in the same update or after it).
  IF (NEW.prefill_name IS DISTINCT FROM OLD.prefill_name
      OR NEW.prefill_phone IS DISTINCT FROM OLD.prefill_phone
      OR (OLD.decline_note IS NOT NULL AND NEW.decline_note IS DISTINCT FROM OLD.decline_note))
    AND NOT (NEW.erased_at IS NOT NULL
      AND NEW.prefill_name IS NULL AND NEW.prefill_phone IS NULL AND NEW.decline_note IS NULL)
  THEN
    RAISE EXCEPTION 'the prefill and the decline note are only ever erased'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_applications_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION sales_applications_status_moves() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was text := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status::text END;
  now_status text := NEW.status::text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF now_status <> 'sent' OR NEW.refused_submits <> 0 OR NEW.erased_at IS NOT NULL THEN
      RAISE EXCEPTION 'an application starts sent'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_applications_status_moves';
    END IF;
    RETURN NEW;
  END IF;
  -- A link past its expiry can't be submitted, whatever the caller's clock says (review L3).
  IF was = 'sent' AND now_status = 'submitted' AND NEW.expires_at <= now() THEN
    RAISE EXCEPTION 'this link has expired'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_applications_status_moves';
  END IF;
  -- Erasure ends an application where it stands: nothing is left to decide on.
  IF OLD.erased_at IS NOT NULL AND was <> now_status THEN
    RAISE EXCEPTION 'an erased application never moves again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_applications_status_moves';
  END IF;
  IF was <> now_status AND NOT (
    (was = 'sent' AND now_status IN ('submitted', 'expired', 'withdrawn'))
    OR (was = 'submitted' AND now_status IN ('accepted', 'declined')))
  THEN
    RAISE EXCEPTION 'an application moves sent → submitted | expired | withdrawn, then accepted | declined'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_applications_status_moves';
  END IF;
  RETURN NEW;
END;
$$;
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
CREATE OR REPLACE FUNCTION sales_application_details_erased_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' OR NOT EXISTS (SELECT 1 FROM sales_applications a
      WHERE a.organization_id = OLD.organization_id AND a.id = OLD.application_id
        AND a.status::text IN ('declined', 'submitted') AND a.erased_at IS NOT NULL)
  THEN
    RAISE EXCEPTION 'an applicant''s details are deleted only when the application is erased'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_application_details_erased_only';
  END IF;
  RETURN OLD;
END;
$$;
