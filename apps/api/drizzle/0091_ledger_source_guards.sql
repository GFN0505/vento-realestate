CREATE UNIQUE INDEX "journal_entries_one_reversal" ON "journal_entries" USING btree ("organization_id","source_type","source_id") WHERE "journal_entries"."event" in ('reversed', 'reversed_covered');--> statement-breakpoint
CREATE UNIQUE INDEX "posting_links_one_reversal" ON "posting_links" USING btree ("organization_id","source_type","source_id") WHERE "posting_links"."event" in ('reversed', 'reversed_covered');--> statement-breakpoint

-- Finance slice 2 PR 3 (plan §3 `0091`, §10; decisions 0057 and 0063): the open-date guards at
-- the source. The services check first (the ledger seam's assertOpen, under the same FOR SHARE
-- read of the books row); these keep a raw write or a forgotten path from putting money into a
-- locked month, or before the books' start once the opening balances are sent (0057's freeze).
-- A company with no books row, or whose openings aren't sent, passes the start check; nothing is
-- refused for a company that has never opened Accounting. Opening receipts are dated before the
-- books by design (their posting is guarded on the entry, dated the start), and goods received
-- are never refused (0063): they post on the first open day instead. Later slices add bills,
-- bill payments, remittances and bank items in their own guards migrations.
--
-- Refusals raise check_violation with CONSTRAINT = 'ledger_source_open', DETAIL the reason
-- (books_locked | books_before_start) and HINT the day it names, so the service maps a race to
-- the same words assertOpen uses.
CREATE FUNCTION ledger_source_open(p_org uuid, p_entity uuid, p_on date, p_what text)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b record;
BEGIN
  SELECT s.ledger_start_on, s.opening_sent_at, s.locked_through INTO b
    FROM books_settings s
    WHERE s.organization_id = p_org AND s.entity_id = p_entity
    FOR SHARE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF b.locked_through IS NOT NULL AND p_on <= b.locked_through THEN
    RAISE EXCEPTION '% dated % is in a locked month: the books are locked through %',
      p_what, p_on, b.locked_through
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_source_open',
        DETAIL = 'books_locked', HINT = b.locked_through::text;
  END IF;
  IF b.opening_sent_at IS NOT NULL AND b.ledger_start_on IS NOT NULL
      AND p_on <= b.ledger_start_on THEN
    RAISE EXCEPTION '% dated % is before the books, which start after %',
      p_what, p_on, b.ledger_start_on
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_source_open',
        DETAIL = 'books_before_start', HINT = b.ledger_start_on::text;
  END IF;
END;
$$;
--> statement-breakpoint

-- Each source's company and date. A reversal is dated the Lagos day it was written (UTC+1, no
-- daylight saving: 23:30 UTC on 31 Dec is 1 Jan), as its posting is; a refund the day its ending
-- takes effect; a refund payment the day the bank paid it.
CREATE FUNCTION ledger_source_open_check() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_entity uuid;
  v_on date;
BEGIN
  IF TG_TABLE_NAME = 'receipts' THEN
    IF NEW.kind::text = 'opening' THEN
      RETURN NEW;
    END IF;
    PERFORM ledger_source_open(NEW.organization_id, NEW.entity_id, NEW.received_on, 'a receipt');
  ELSIF TG_TABLE_NAME = 'receipt_reversals' THEN
    SELECT r.entity_id INTO v_entity FROM receipts r
      WHERE r.organization_id = NEW.organization_id AND r.id = NEW.receipt_id;
    v_on := (coalesce(NEW.created_at, now()) AT TIME ZONE 'Africa/Lagos')::date;
    IF v_entity IS NOT NULL THEN
      PERFORM ledger_source_open(NEW.organization_id, v_entity, v_on, 'a receipt reversal');
    END IF;
  ELSIF TG_TABLE_NAME = 'refunds' THEN
    SELECT e.ended_on INTO v_on FROM subscription_endings e
      WHERE e.organization_id = NEW.organization_id AND e.id = NEW.ending_id;
    IF v_on IS NOT NULL THEN
      PERFORM ledger_source_open(NEW.organization_id, NEW.entity_id, v_on, 'a refund');
    END IF;
  ELSIF TG_TABLE_NAME = 'refund_payments' THEN
    PERFORM ledger_source_open(NEW.organization_id, NEW.entity_id, NEW.paid_on, 'a refund payment');
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER receipts_ledger_open
  BEFORE INSERT ON receipts
  FOR EACH ROW EXECUTE FUNCTION ledger_source_open_check();
--> statement-breakpoint
CREATE TRIGGER receipt_reversals_ledger_open
  BEFORE INSERT ON receipt_reversals
  FOR EACH ROW EXECUTE FUNCTION ledger_source_open_check();
--> statement-breakpoint
CREATE TRIGGER refunds_ledger_open
  BEFORE INSERT ON refunds
  FOR EACH ROW EXECUTE FUNCTION ledger_source_open_check();
--> statement-breakpoint
CREATE TRIGGER refund_payments_ledger_open
  BEFORE INSERT ON refund_payments
  FOR EACH ROW EXECUTE FUNCTION ledger_source_open_check();
