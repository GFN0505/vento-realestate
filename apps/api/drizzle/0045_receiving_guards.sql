-- Goods received (Projects & site slice 4 PR 6, plan §2, §4). The app connects as the table
-- owner, so triggers, not grants, keep these. Each raises check_violation naming itself in
-- CONSTRAINT (isGuardViolation tells them apart), and every function pins its search_path.
-- 0044 created `reject_reason` in this same transaction, so statuses are compared as text.

-- A receipt is evidence: never deleted, and nothing about it changes except its reversal, which
-- is written once (when, who, why). A reversal on a closed or cancelled PO is refused: closing
-- settled what arrived (question 17).
CREATE FUNCTION goods_receipts_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  po_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'goods received are reversed, never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipts_append_only';
  END IF;
  IF (to_jsonb(NEW) - 'reversed_at' - 'reversed_by_user_id' - 'reversed_reason' - 'updated_at')
      IS DISTINCT FROM
     (to_jsonb(OLD) - 'reversed_at' - 'reversed_by_user_id' - 'reversed_reason' - 'updated_at')
    OR (OLD.reversed_at IS NOT NULL AND (
      NEW.reversed_at IS DISTINCT FROM OLD.reversed_at
      OR NEW.reversed_by_user_id IS DISTINCT FROM OLD.reversed_by_user_id
      OR NEW.reversed_reason IS DISTINCT FROM OLD.reversed_reason))
  THEN
    RAISE EXCEPTION 'goods received do not change: only a reversal is recorded, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipts_append_only';
  END IF;
  IF OLD.reversed_at IS NULL AND NEW.reversed_at IS NOT NULL THEN
    SELECT p.status::text INTO po_status FROM purchase_orders p
      WHERE p.organization_id = NEW.organization_id AND p.id = NEW.purchase_order_id;
    IF po_status IN ('closed', 'cancelled') THEN
      RAISE EXCEPTION 'goods received on a closed purchase order are not reversed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipts_append_only';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER goods_receipts_append_only
  BEFORE UPDATE OR DELETE ON goods_receipts
  FOR EACH ROW EXECUTE FUNCTION goods_receipts_append_only();
--> statement-breakpoint
-- Goods are received only on an issued PO still expecting them (approved or partly received),
-- from its own vendor and in its own company.
CREATE FUNCTION goods_receipts_po_open() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  po record;
BEGIN
  SELECT p.status::text AS status, p.vendor_id, p.entity_id INTO po
    FROM purchase_orders p
    WHERE p.organization_id = NEW.organization_id AND p.id = NEW.purchase_order_id;
  IF NOT FOUND OR po.status NOT IN ('approved', 'partially_received') THEN
    RAISE EXCEPTION 'goods are received only on an approved, open purchase order'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipts_po_open';
  END IF;
  IF NEW.vendor_id IS DISTINCT FROM po.vendor_id OR NEW.entity_id IS DISTINCT FROM po.entity_id THEN
    RAISE EXCEPTION 'a receipt names its purchase order''s vendor and company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipts_vendor_matches';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER goods_receipts_po_open
  BEFORE INSERT ON goods_receipts
  FOR EACH ROW EXECUTE FUNCTION goods_receipts_po_open();
--> statement-breakpoint
-- A receipt's lines are what arrived: never changed or removed (a reversal covers the whole
-- receipt), and added only to a receipt not reversed.
CREATE FUNCTION goods_receipt_lines_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM goods_receipts r
      WHERE r.organization_id = NEW.organization_id AND r.id = NEW.receipt_id
        AND r.reversed_at IS NOT NULL)
    THEN
      RAISE EXCEPTION 'a reversed receipt takes no lines'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipt_lines_fixed';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'goods received lines do not change: reverse the receipt instead'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipt_lines_fixed';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER goods_receipt_lines_fixed
  BEFORE INSERT OR UPDATE OR DELETE ON goods_receipt_lines
  FOR EACH ROW EXECUTE FUNCTION goods_receipt_lines_fixed();
--> statement-breakpoint
-- Goods are valued at the PO's own rate (the PO line's, fixed once approved), so actual cost is
-- what was ordered, never a rate typed on site.
CREATE FUNCTION goods_receipt_lines_rate_matches() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM purchase_order_lines l
    WHERE l.organization_id = NEW.organization_id AND l.id = NEW.purchase_order_line_id
      AND l.rate = NEW.rate)
  THEN
    RAISE EXCEPTION 'goods received are valued at the purchase order line''s rate'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipt_lines_rate_matches';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER goods_receipt_lines_rate_matches
  BEFORE INSERT ON goods_receipt_lines
  FOR EACH ROW EXECUTE FUNCTION goods_receipt_lines_rate_matches();
--> statement-breakpoint
-- Over-receipt is refused (plan §2): Σ accepted on receipts not reversed stays within the line's
-- ordered quantity. Rejected quantities don't count (the vendor can redeliver, question 12). The
-- PO row is locked first, so two receipts racing for the last bags are checked one after the
-- other even when a caller skipped the service's own lock; each statement then reads what the
-- other committed.
CREATE FUNCTION goods_receipt_within_order() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  ordered numeric;
  accepted numeric;
BEGIN
  PERFORM 1 FROM purchase_orders p
    WHERE p.organization_id = NEW.organization_id AND p.id = NEW.purchase_order_id FOR UPDATE;
  SELECT l.quantity INTO ordered FROM purchase_order_lines l
    WHERE l.organization_id = NEW.organization_id AND l.id = NEW.purchase_order_line_id;
  SELECT coalesce(sum(gl.quantity_accepted), 0) INTO accepted
    FROM goods_receipt_lines gl
    JOIN goods_receipts r ON r.organization_id = gl.organization_id AND r.id = gl.receipt_id
    WHERE gl.organization_id = NEW.organization_id
      AND gl.purchase_order_line_id = NEW.purchase_order_line_id
      AND r.reversed_at IS NULL;
  IF accepted > ordered THEN
    RAISE EXCEPTION 'more accepted than ordered on a purchase order line (% > %)', accepted, ordered
      USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipt_within_order';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER goods_receipt_within_order
  AFTER INSERT ON goods_receipt_lines
  FOR EACH ROW EXECUTE FUNCTION goods_receipt_within_order();
--> statement-breakpoint
-- Photos of a delivery note are part of the evidence: never changed or removed.
CREATE FUNCTION goods_receipt_photos_fixed() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'photos of a delivery note do not change'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipt_photos_fixed';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER goods_receipt_photos_fixed
  BEFORE UPDATE OR DELETE ON goods_receipt_photos
  FOR EACH ROW EXECUTE FUNCTION goods_receipt_photos_fixed();
--> statement-breakpoint
-- Both files of a photo are delivery-note uploads (decision 0025): a site photo, certificate or
-- PO PDF can't pose as one.
CREATE FUNCTION goods_receipt_photos_purpose() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF (SELECT count(*) FROM files f
      WHERE f.organization_id = NEW.organization_id AND f.id IN (NEW.file_id, NEW.thumb_file_id)
        AND f.purpose::text = 'delivery_note') <> 2
  THEN
    RAISE EXCEPTION 'a delivery note photo must be a delivery note upload'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'goods_receipt_photos_purpose';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER goods_receipt_photos_purpose
  BEFORE INSERT ON goods_receipt_photos
  FOR EACH ROW EXECUTE FUNCTION goods_receipt_photos_purpose();
--> statement-breakpoint
-- 0043's rule, extended: nothing is received or reversed under an archived project, or a project
-- of an archived company.
CREATE TRIGGER project_children_writable
  BEFORE INSERT OR UPDATE OR DELETE ON goods_receipts
  FOR EACH ROW EXECUTE FUNCTION project_children_writable();
--> statement-breakpoint
-- TRUNCATE skips row triggers; refuse it here too (0029's function).
CREATE TRIGGER goods_receipts_no_truncate
  BEFORE TRUNCATE ON goods_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER goods_receipt_lines_no_truncate
  BEFORE TRUNCATE ON goods_receipt_lines
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
--> statement-breakpoint
CREATE TRIGGER goods_receipt_photos_no_truncate
  BEFORE TRUNCATE ON goods_receipt_photos
  FOR EACH STATEMENT EXECUTE FUNCTION projects_no_truncate();
