-- Sales slice 6 (plan §3, decision 0049): the guards for allocations and signed contracts. The app
-- connects as the table owner, so triggers, not grants, keep these. Each raises check_violation
-- naming itself in CONSTRAINT (isGuardViolation tells them apart), and every function pins its
-- search_path. 0076 added file purposes in this same migration run, so enums are compared as text.

-- No unit may be allocated without its record: before slice 6 any write could move a sold unit to
-- `allocated`, and unit_allocations (0076) starts empty. Stop here rather than guard a lie.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM units u WHERE u.status::text = 'allocated'
      AND NOT EXISTS (SELECT 1 FROM unit_allocations a
        WHERE a.organization_id = u.organization_id AND a.unit_id = u.id AND a.ended_at IS NULL))
  THEN
    RAISE EXCEPTION 'units are allocated without an allocation record; record them before 0077';
  END IF;
END;
$$;
--> statement-breakpoint
-- units_status_moves (0075), with the allocation tied to its record: a sold unit becomes
-- `allocated` only while a current allocation names it, and leaves `allocated` for `available`
-- only once none does (slice 7 ends it first, in the same transaction). An undone sales register
-- import may also put an allocated unit back to `not_released` (PR 4): its own allocation is
-- deleted first, then the unit moves while its imported sale is still being undone.
CREATE OR REPLACE FUNCTION units_status_moves() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was text := OLD.status::text;
  now_status text := NEW.status::text;
  current_allocation boolean;
BEGIN
  IF was = now_status
    OR (was = 'available' AND now_status IN ('not_released', 'reserved'))
    OR (was = 'not_released' AND now_status = 'available')
    OR (was = 'reserved' AND now_status IN ('available', 'subscribed'))
    OR (was = 'subscribed' AND now_status = 'available')
  THEN
    RETURN NEW;
  END IF;
  current_allocation := EXISTS (SELECT 1 FROM unit_allocations a
    WHERE a.organization_id = NEW.organization_id AND a.unit_id = NEW.id
      AND a.ended_at IS NULL);
  IF was = 'subscribed' AND now_status = 'allocated' AND current_allocation THEN
    RETURN NEW;
  END IF;
  -- Handover (R4) is of an allocated unit whose allocation still stands.
  IF was = 'allocated' AND now_status = 'handed_over' AND current_allocation THEN
    RETURN NEW;
  END IF;
  IF was = 'allocated' AND now_status = 'available' AND NOT current_allocation THEN
    RETURN NEW;
  END IF;
  IF was = 'allocated' AND now_status = 'not_released' AND NOT current_allocation
    AND EXISTS (SELECT 1 FROM subscriptions s
      WHERE s.organization_id = NEW.organization_id AND s.unit_id = NEW.id
        AND import_undoing(s.organization_id, s.import_job_id))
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
  IF was = 'subscribed' AND now_status = 'not_released'
    AND EXISTS (SELECT 1 FROM subscriptions s
      WHERE s.organization_id = NEW.organization_id AND s.unit_id = NEW.id
        AND import_undoing(s.organization_id, s.import_job_id))
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a unit cannot move from % to %', was, now_status
    USING ERRCODE = 'check_violation', CONSTRAINT = 'units_status_moves';
END;
$$;
--> statement-breakpoint
-- A unit is born available, not released, or sold by a sales register import (0072); reserved,
-- allocated and handed over are reached only through their moves above, never inserted.
CREATE FUNCTION units_born() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.status::text IN ('reserved', 'allocated', 'handed_over') THEN
    RAISE EXCEPTION 'a unit starts available, not released or sold, never %', NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'units_born';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER units_born BEFORE INSERT ON units
  FOR EACH ROW EXECUTE FUNCTION units_born();
--> statement-breakpoint
-- An allocation is born on a sold sale (active or completed), dated no later than Lagos today, and
-- a letter allocation names an allocation letter of the same subscription. Afterwards every column
-- is frozen except the ending (slice 7), set once.
CREATE FUNCTION unit_allocations_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM subscriptions s
        WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id
          AND s.status::text IN ('active', 'completed'))
      OR NEW.allocated_on > (now() AT TIME ZONE 'Africa/Lagos')::date
      OR NEW.ended_at IS NOT NULL
      OR (NEW.letter_document_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sales_documents d
        WHERE d.organization_id = NEW.organization_id AND d.id = NEW.letter_document_id
          AND d.subscription_id = NEW.subscription_id
          AND d.kind::text = 'allocation_letter'))
    THEN
      RAISE EXCEPTION 'an allocation is made on a sold sale, by its own allocation letter or an import'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'unit_allocations_flow';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.unit_id IS DISTINCT FROM OLD.unit_id
    OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
    OR NEW.source IS DISTINCT FROM OLD.source
    OR NEW.allocated_on IS DISTINCT FROM OLD.allocated_on
    OR NEW.letter_document_id IS DISTINCT FROM OLD.letter_document_id
    OR NEW.import_job_id IS DISTINCT FROM OLD.import_job_id
    OR NEW.percent_paid IS DISTINCT FROM OLD.percent_paid
    OR NEW.threshold_percent IS DISTINCT FROM OLD.threshold_percent
    OR NEW.allocated_by_user_id IS DISTINCT FROM OLD.allocated_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.ended_at IS NOT NULL AND (NEW.ended_at IS DISTINCT FROM OLD.ended_at
      OR NEW.ended_reason IS DISTINCT FROM OLD.ended_reason))
  THEN
    RAISE EXCEPTION 'an allocation does not change; only ending it is recorded, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unit_allocations_flow';
  END IF;
  -- Ending follows the sale's ending: a cancelled sale ends it `cancelled`, a defaulted one
  -- `defaulted` (slice 7, in the same transaction, after the sale moves).
  IF OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM subscriptions s
      WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id
        AND s.status::text = NEW.ended_reason::text)
  THEN
    RAISE EXCEPTION 'an allocation ends only as its sale ends, with the same reason'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unit_allocations_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER unit_allocations_flow
  BEFORE INSERT OR UPDATE ON unit_allocations
  FOR EACH ROW EXECUTE FUNCTION unit_allocations_flow();
--> statement-breakpoint
-- An import allocation carries the sales register import that recorded it, written while that
-- import is being imported (0072's rule for every imported record).
CREATE TRIGGER import_stamp_born BEFORE INSERT ON unit_allocations
  FOR EACH ROW EXECUTE FUNCTION import_stamp_born();
--> statement-breakpoint
-- At commit, the unit and its allocations agree: a current allocation's unit is allocated (or
-- handed over, R4), and a unit left without one isn't allocated. A service that writes one side
-- and forgets the other fails.
CREATE FUNCTION unit_allocations_unit_matches() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  r unit_allocations%ROWTYPE;
  unit_status text;
  has_current boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  SELECT u.status::text INTO unit_status FROM units u
    WHERE u.organization_id = r.organization_id AND u.id = r.unit_id;
  has_current := EXISTS (SELECT 1 FROM unit_allocations a
    WHERE a.organization_id = r.organization_id AND a.unit_id = r.unit_id
      AND a.ended_at IS NULL);
  IF (has_current AND unit_status NOT IN ('allocated', 'handed_over'))
    OR (NOT has_current AND unit_status = 'allocated')
  THEN
    RAISE EXCEPTION 'a unit is allocated exactly while a current allocation names it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'unit_allocations_unit_matches';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER unit_allocations_unit_matches
  AFTER INSERT OR UPDATE OR DELETE ON unit_allocations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION unit_allocations_unit_matches();
--> statement-breakpoint
-- Allocations are history: never deleted, except an import's own while that import is being
-- undone in this transaction (0048's exception, import_undoing from 0072).
CREATE FUNCTION unit_allocations_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF OLD.source::text = 'import' AND import_undoing(OLD.organization_id, OLD.import_job_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'an allocation cannot be deleted; ending the sale ends it'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'unit_allocations_kept';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER unit_allocations_kept
  BEFORE DELETE ON unit_allocations
  FOR EACH ROW EXECUTE FUNCTION unit_allocations_kept();
--> statement-breakpoint
-- A signed contract version is the next number for its subscription and an attached
-- `sales_contract` file of this organization; afterwards only its removal is recorded, once.
-- Never deleted (the file stays under kept/).
CREATE FUNCTION sales_contract_versions_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a signed contract version cannot be deleted; remove it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_contract_versions_flow';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM files f
        WHERE f.organization_id = NEW.organization_id AND f.id = NEW.file_id
          AND f.purpose::text = 'sales_contract' AND f.attached_at IS NOT NULL)
      OR NEW.removed_at IS NOT NULL
      OR NEW.version_no <> 1 + coalesce((SELECT max(v.version_no) FROM sales_contract_versions v
        WHERE v.organization_id = NEW.organization_id
          AND v.subscription_id = NEW.subscription_id), 0)
    THEN
      RAISE EXCEPTION 'a signed contract version is the next one, with an attached contract file'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_contract_versions_flow';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.subscription_id IS DISTINCT FROM OLD.subscription_id
    OR NEW.version_no IS DISTINCT FROM OLD.version_no
    OR NEW.file_id IS DISTINCT FROM OLD.file_id
    OR NEW.signed_on IS DISTINCT FROM OLD.signed_on
    OR NEW.note IS DISTINCT FROM OLD.note
    OR NEW.uploaded_by_user_id IS DISTINCT FROM OLD.uploaded_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (OLD.removed_at IS NOT NULL AND (NEW.removed_at IS DISTINCT FROM OLD.removed_at
      OR NEW.removed_by_user_id IS DISTINCT FROM OLD.removed_by_user_id
      OR NEW.removed_reason IS DISTINCT FROM OLD.removed_reason))
  THEN
    RAISE EXCEPTION 'a signed contract version is kept as uploaded; only removing it is recorded'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_contract_versions_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sales_contract_versions_flow
  BEFORE INSERT OR UPDATE OR DELETE ON sales_contract_versions
  FOR EACH ROW EXECUTE FUNCTION sales_contract_versions_flow();
--> statement-breakpoint
-- 0057's rule by letter kind: a letter's stored files are PDFs of its own kind, of this
-- organization, nothing else.
CREATE OR REPLACE FUNCTION sales_documents_file_purpose() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  wanted text := CASE NEW.kind::text
    WHEN 'letter_of_offer' THEN 'letter_of_offer_pdf'
    WHEN 'allocation_letter' THEN 'allocation_letter_pdf'
  END;
BEGIN
  IF (NEW.file_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM files f
      WHERE f.organization_id = NEW.organization_id AND f.id = NEW.file_id
        AND f.purpose::text = wanted))
    OR (NEW.void_file_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM files f
      WHERE f.organization_id = NEW.organization_id AND f.id = NEW.void_file_id
        AND f.purpose::text = wanted))
  THEN
    RAISE EXCEPTION 'a letter''s file must be a PDF of its own kind'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sales_documents_file_purpose';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too (0047's function).
CREATE TRIGGER unit_allocations_no_truncate BEFORE TRUNCATE ON unit_allocations
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
CREATE TRIGGER sales_contract_versions_no_truncate BEFORE TRUNCATE ON sales_contract_versions
  FOR EACH STATEMENT EXECUTE FUNCTION sales_no_truncate();
--> statement-breakpoint
-- An allocation letter has at most 20 versions (reissues); the service says so first.
ALTER TABLE sales_documents ADD CONSTRAINT sales_documents_allocation_versions
  CHECK (kind::text <> 'allocation_letter' OR version <= 20);
