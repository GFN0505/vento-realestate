-- Sales slice 4 (plan §3 *Guards*): the buyer application form and files held for review
-- (decision 0047). The app connects as the table owner, so triggers, not grants, keep these. Each
-- raises check_violation naming itself in CONSTRAINT (isGuardViolation tells them apart), and every
-- function pins its search_path. 0065 ran in this same transaction and added a value to
-- file_purpose, so file purposes are compared as text throughout.

-- An application is history: it ends (expired, withdrawn, declined, erased), it never goes away.
CREATE FUNCTION sales_applications_never_deleted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'applications are kept: withdraw, decline or erase them instead'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_applications_never_deleted';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_applications_never_deleted BEFORE DELETE ON sales_applications
  FOR EACH ROW EXECUTE FUNCTION sales_applications_never_deleted();
--> statement-breakpoint
CREATE TRIGGER sales_applications_no_truncate BEFORE TRUNCATE ON sales_applications
  FOR EACH STATEMENT EXECUTE FUNCTION sales_applications_never_deleted();
--> statement-breakpoint
-- The link, its project and company, its number, who sent it and what it names never change.
-- What it's answered under is taken once; refusals only count up; each decision and end is set
-- once; erasure is set once and is the only thing that clears the prefill and the decline note.
CREATE FUNCTION sales_applications_fixed() RETURNS trigger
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
CREATE TRIGGER sales_applications_fixed BEFORE UPDATE ON sales_applications
  FOR EACH ROW EXECUTE FUNCTION sales_applications_fixed();
--> statement-breakpoint
-- The state machine (plan §2): sent → submitted | expired | withdrawn; submitted → accepted |
-- declined. A new row starts sent. Every other status is final.
CREATE FUNCTION sales_applications_status_moves() RETURNS trigger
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
CREATE TRIGGER sales_applications_status_moves BEFORE INSERT OR UPDATE ON sales_applications
  FOR EACH ROW EXECUTE FUNCTION sales_applications_status_moves();
--> statement-breakpoint
-- What the applicant typed is written once, by the submit that moves its application to
-- submitted (checked at commit, so the row may come first): the application is submitted, and was
-- submitted in this transaction (the submit sets submitted_at to now()).
CREATE FUNCTION sales_application_details_born() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  app_status text;
  app_submitted timestamptz;
BEGIN
  SELECT a.status::text, a.submitted_at INTO app_status, app_submitted FROM sales_applications a
    WHERE a.organization_id = NEW.organization_id AND a.id = NEW.application_id;
  IF app_status IS DISTINCT FROM 'submitted' OR app_submitted IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'an application''s details are written by the submit, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_application_details_born';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sales_application_details_born
  AFTER INSERT ON sales_application_details
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION sales_application_details_born();
--> statement-breakpoint
-- Three changes only (decision 0047): Accept clears the sealed ID number (it now lives on the
-- buyer's KYC); key rotation re-seals it with the last four unchanged while it waits; and
-- releasing the files clears their ids. Everything the applicant typed stays as typed.
CREATE FUNCTION sales_application_details_fixed() RETURNS trigger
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
    -- Cleared on Accept, or re-sealed (rotation) while it waits for review.
    IF NOT ((NEW.id_number_hash IS NULL AND app_status = 'accepted')
      OR (NEW.id_number_hash IS NOT NULL AND app_status = 'submitted'))
    THEN
      RAISE EXCEPTION 'the sealed ID number is cleared on Accept or re-sealed while it waits'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_application_details_fixed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_application_details_fixed BEFORE UPDATE ON sales_application_details
  FOR EACH ROW EXECUTE FUNCTION sales_application_details_fixed();
--> statement-breakpoint
-- Deleted only by erasure: its application declined and marked erased (owner, question 18).
CREATE FUNCTION sales_application_details_erased_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' OR NOT EXISTS (SELECT 1 FROM sales_applications a
      WHERE a.organization_id = OLD.organization_id AND a.id = OLD.application_id
        AND a.status::text = 'declined' AND a.erased_at IS NOT NULL)
  THEN
    RAISE EXCEPTION 'an applicant''s details are deleted only when the application is erased'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_application_details_erased_only';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_application_details_erased_only BEFORE DELETE ON sales_application_details
  FOR EACH ROW EXECUTE FUNCTION sales_application_details_erased_only();
--> statement-breakpoint
CREATE TRIGGER sales_application_details_no_truncate BEFORE TRUNCATE ON sales_application_details
  FOR EACH STATEMENT EXECUTE FUNCTION sales_application_details_erased_only();
--> statement-breakpoint
-- A company's form options are kept and versioned: every change moves the version by one.
CREATE FUNCTION application_form_options_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'application form options are kept: change them instead'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'application_form_options_kept';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER application_form_options_kept BEFORE DELETE ON application_form_options
  FOR EACH ROW EXECUTE FUNCTION application_form_options_kept();
--> statement-breakpoint
CREATE TRIGGER application_form_options_no_truncate BEFORE TRUNCATE ON application_form_options
  FOR EACH STATEMENT EXECUTE FUNCTION application_form_options_kept();
--> statement-breakpoint
CREATE FUNCTION application_form_options_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.version IS DISTINCT FROM OLD.version + 1
  THEN
    RAISE EXCEPTION 'form options keep their company, and every change moves the version by one'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'application_form_options_fixed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER application_form_options_fixed BEFORE UPDATE ON application_form_options
  FOR EACH ROW EXECUTE FUNCTION application_form_options_fixed();
--> statement-breakpoint
-- Files (0019's functions, replaced for decision 0047). A file a record holds is kept for the life
-- of the organization, except a held-for-review file once released (`deleting`): the files sweep
-- removes its `review/` object, then its row.
CREATE OR REPLACE FUNCTION files_attached_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.attached_at IS NOT NULL
    AND NOT (OLD.purpose::text = 'application_document' AND OLD.status::text = 'deleting')
  THEN
    RAISE EXCEPTION 'a file attached to a record cannot be deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'files_attached_kept';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
-- As 0019, plus: an attached held-for-review file may go ready → deleting (released) once no
-- application's details point at it, and its display name may then be blanked. Its `review/`
-- key never changes (files_object_key_layout fixes it; only incoming → kept moves).
CREATE OR REPLACE FUNCTION files_ready_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  held boolean := OLD.purpose::text = 'application_document';
BEGIN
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
