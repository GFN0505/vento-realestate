-- Finance slice 7 PR 1 (plan §3 `0105`, decisions 0077 and 0078): the guards for FX rates and
-- revaluation. Each function sets its search_path, reads only rows of NEW's (or OLD's)
-- organization and raises check_violation naming its guard in CONSTRAINT (isGuardViolation tells
-- them apart); DETAIL says which rule, for tests and logs. The services check first under the same
-- locks, so these only stop a raw write or a forgotten path. Nothing in production holds a rate or
-- a run yet: the tables are new and empty.

-- The two new ledger sources post one event each (0104 added and committed the enum values). The
-- pair list is re-added NOT VALID and then validated, as 0093 did. The DROP and ADD take ACCESS
-- EXCLUSIVE on journal_entries, and the migrator runs every pending migration in one transaction,
-- so the table can be neither read nor written until it commits, the validating scan included:
-- postings and every ledger read wait for the deploy step. (The NOT VALID split would only let
-- the scan run under VALIDATE's weaker lock if this file ran on its own.) Pre-deploy:
-- `select count(*) from journal_entries` gives the scan's size. Same text as the schema's
-- (SOURCE_EVENT_PAIRS), so drizzle sees no drift.
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_event" CHECK (("journal_entries"."source_type"::text, "journal_entries"."event"::text) in (('receipt', 'recorded'), ('receipt', 'reversed'), ('receipt', 'reversed_covered'), ('refund', 'due'), ('refund_payment', 'paid'), ('grn', 'received'), ('grn', 'reversed'), ('grn', 'reversed_covered'), ('opening_position', 'imported'), ('opening_position', 'undone'), ('opening_position', 'undone_covered'), ('opening_balance', 'posted'), ('manual_journal', 'posted'), ('manual_journal', 'reversed'), ('fx_revaluation', 'posted'), ('opening_revaluation', 'posted'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint

-- As 0090's, with `opening_revaluation` beside the other opening sources (decision 0057): dated
-- exactly the books' start date. The lock check stays first, so a start revaluation is refused
-- once any month after the start is locked, and a month-end revaluation dated the start (or
-- before it) is refused as any other record is. Replaced in place: the trigger keeps calling it.
CREATE OR REPLACE FUNCTION journal_entries_open() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b books_settings%ROWTYPE;
BEGIN
  SELECT * INTO b FROM books_settings s
    WHERE s.organization_id = NEW.organization_id AND s.entity_id = NEW.entity_id
    FOR SHARE;
  IF b.organization_id IS NULL OR b.started_at IS NULL THEN
    RAISE EXCEPTION 'this company''s books haven''t started'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_books_not_started';
  END IF;
  IF b.locked_through IS NOT NULL AND NEW.entry_date <= b.locked_through THEN
    RAISE EXCEPTION 'this company''s books are locked through %', b.locked_through
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_period_locked';
  END IF;
  IF NEW.source_type::text IN ('opening_balance', 'opening_position', 'opening_revaluation') THEN
    IF NEW.entry_date <> b.ledger_start_on THEN
      RAISE EXCEPTION 'opening entries are dated the books'' start date, %', b.ledger_start_on
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_before_start';
    END IF;
  ELSIF NEW.entry_date <= b.ledger_start_on THEN
    RAISE EXCEPTION 'this company''s books start after %', b.ledger_start_on
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_before_start';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- A rate's identity (organization, currency, date, source, who entered it, when) never changes.
-- Its value and note change only while it is live and no revaluation input names it, and each
-- change moves the version by exactly one. Withdrawing sets the three withdraw fields once (the
-- table's check keeps them together) and changes nothing else; a withdrawn rate never changes
-- again and is never deleted. A rate a revaluation input names is never deleted either (the
-- input's foreign key restricts too). The copied uses (receipts, sales, refund payments, opening
-- and draft lines carry the value, not a key) are checked by the service under the row lock
-- (decision 0077).
CREATE FUNCTION fx_rates_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_changed boolean;
  v_step integer;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'FX rates are never truncated'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_rates_guard', DETAIL = 'truncate';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.withdrawn_at IS NOT NULL THEN
      RAISE EXCEPTION 'a withdrawn rate is kept'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_rates_guard',
          DETAIL = 'delete_withdrawn';
    END IF;
    IF EXISTS (SELECT 1 FROM fx_revaluation_lines l
        WHERE l.organization_id = OLD.organization_id AND l.fx_rate_id = OLD.id) THEN
      RAISE EXCEPTION 'a rate a revaluation used is kept'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_rates_guard', DETAIL = 'delete_used';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.id <> OLD.id OR NEW.organization_id <> OLD.organization_id
    OR NEW.currency <> OLD.currency OR NEW.rate_date <> OLD.rate_date
    OR NEW.source <> OLD.source OR NEW.entered_by_user_id <> OLD.entered_by_user_id
    OR NEW.created_at <> OLD.created_at
  THEN
    RAISE EXCEPTION 'a rate''s currency, date, source and who entered it never change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_rates_guard', DETAIL = 'fixed';
  END IF;
  IF OLD.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'a withdrawn rate never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_rates_guard', DETAIL = 'withdrawn';
  END IF;
  v_changed := NEW.rate <> OLD.rate OR NEW.note IS DISTINCT FROM OLD.note;
  IF NEW.withdrawn_at IS NOT NULL THEN
    IF v_changed OR NEW.version <> OLD.version THEN
      RAISE EXCEPTION 'withdrawing a rate changes nothing else'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_rates_guard',
          DETAIL = 'withdraw_changes';
    END IF;
    RETURN NEW;
  END IF;
  IF v_changed AND EXISTS (SELECT 1 FROM fx_revaluation_lines l
      WHERE l.organization_id = OLD.organization_id AND l.fx_rate_id = OLD.id) THEN
    RAISE EXCEPTION 'a rate a revaluation used can''t be changed: withdraw it and add the right one'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_rates_guard', DETAIL = 'used';
  END IF;
  v_step := CASE WHEN v_changed THEN 1 ELSE 0 END;
  IF NEW.version <> OLD.version + v_step THEN
    RAISE EXCEPTION 'a rate''s version moves by one with each change, and only then'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_rates_guard', DETAIL = 'version';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER fx_rates_guard
  BEFORE UPDATE OR DELETE ON fx_rates
  FOR EACH ROW EXECUTE FUNCTION fx_rates_guard();
--> statement-breakpoint
CREATE TRIGGER fx_rates_no_truncate
  BEFORE TRUNCATE ON fx_rates
  FOR EACH STATEMENT EXECUTE FUNCTION fx_rates_guard();
--> statement-breakpoint

-- A run and its inputs are what an auditor reads: never changed or removed. A run with a wrong
-- rate is put right by running that date again (decision 0078).
CREATE FUNCTION fx_revaluations_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'revaluation runs and their inputs are never changed or removed: run the date again'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluations_append_only',
      DETAIL = lower(TG_OP);
END;
$$;
--> statement-breakpoint
CREATE TRIGGER fx_revaluations_append_only
  BEFORE UPDATE OR DELETE ON fx_revaluations
  FOR EACH ROW EXECUTE FUNCTION fx_revaluations_append_only();
--> statement-breakpoint
CREATE TRIGGER fx_revaluations_no_truncate
  BEFORE TRUNCATE ON fx_revaluations
  FOR EACH STATEMENT EXECUTE FUNCTION fx_revaluations_append_only();
--> statement-breakpoint
CREATE TRIGGER fx_revaluation_lines_append_only
  BEFORE UPDATE OR DELETE ON fx_revaluation_lines
  FOR EACH ROW EXECUTE FUNCTION fx_revaluations_append_only();
--> statement-breakpoint
CREATE TRIGGER fx_revaluation_lines_no_truncate
  BEFORE TRUNCATE ON fx_revaluation_lines
  FOR EACH STATEMENT EXECUTE FUNCTION fx_revaluations_append_only();
--> statement-breakpoint

-- A month-end run is dated where a record may be (0103's ledger_source_open: refused in a locked
-- month or on or before the start, with its hint). A start run is dated the books' start, only
-- once they have started and while nothing is locked (decision 0078).
CREATE FUNCTION fx_revaluations_open() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b record;
BEGIN
  IF NEW.kind::text = 'month_end' THEN
    PERFORM ledger_source_open(NEW.organization_id, NEW.entity_id, NEW.revalued_on,
      'a revaluation');
    RETURN NEW;
  END IF;
  SELECT s.ledger_start_on, s.started_at, s.locked_through INTO b
    FROM books_settings s
    WHERE s.organization_id = NEW.organization_id AND s.entity_id = NEW.entity_id
    FOR SHARE;
  IF NOT FOUND OR b.started_at IS NULL THEN
    RAISE EXCEPTION 'the start is revalued only once the books have started'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_start',
        DETAIL = 'not_started';
  END IF;
  IF b.ledger_start_on IS DISTINCT FROM NEW.revalued_on THEN
    RAISE EXCEPTION 'a start revaluation is dated the books'' start, %', b.ledger_start_on
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_start', DETAIL = 'date';
  END IF;
  IF b.locked_through IS NOT NULL THEN
    RAISE EXCEPTION 'the start can''t be revalued once the books are locked through %',
      b.locked_through
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_start', DETAIL = 'locked';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER fx_revaluations_open
  BEFORE INSERT ON fx_revaluations
  FOR EACH ROW EXECUTE FUNCTION fx_revaluations_open();
--> statement-breakpoint

-- An input is on a revalues account of the organization, in that account's currency when it has
-- one (a foreign bank account's own); a bank account's own is the run's company's and names its
-- bank account, any other unit names a sale of the run's company. An input that moves naira is on
-- an account that is live and on in the company (an archived one with nothing to move can still
-- be listed). Its rate is live, in its currency, with its value, source and date copied exactly,
-- and dated on or before the run. The rate is held FOR SHARE, so a withdrawal waits for the run.
-- Nothing is added to a run once it has posted: the inputs are written before the posting link
-- (PR 2's post does so), and an input arriving after it is refused. The run's advisory lock makes
-- an input from another transaction wait for the posting one to commit, then see its link.
-- TODO(slice 7 PR 2): a sale's input should also be in the sale's currency, for the sale's buyer
-- and project; left until the post service writes real sale inputs (plan §12).
CREATE FUNCTION fx_revaluation_lines_check() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  run record;
  acct record;
  r record;
  v_found boolean;
  v_off timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('fx-revaluation:' || NEW.revaluation_id::text, 0));
  SELECT v.entity_id, v.revalued_on INTO run FROM fx_revaluations v
    WHERE v.organization_id = NEW.organization_id AND v.id = NEW.revaluation_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM posting_links p
      WHERE p.organization_id = NEW.organization_id AND p.source_id = NEW.revaluation_id
        AND p.source_type::text IN ('fx_revaluation', 'opening_revaluation')) THEN
    RAISE EXCEPTION 'a posted revaluation takes no more inputs: run the date again'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'run_posted';
  END IF;
  SELECT a.revalues, a.currency::text AS currency, a.archived_at, a.entity_id,
      a.collection_account_id INTO acct
    FROM ledger_accounts a WHERE a.organization_id = NEW.organization_id AND a.id = NEW.account_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NOT acct.revalues THEN
    RAISE EXCEPTION 'only accounts that revalue take revaluation inputs'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'not_revalued';
  END IF;
  IF acct.currency IS NOT NULL AND acct.currency <> NEW.currency::text THEN
    RAISE EXCEPTION 'an input is in its account''s currency'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'currency';
  END IF;
  IF (acct.collection_account_id IS NOT NULL AND (acct.entity_id <> NEW.entity_id
        OR NEW.collection_account_id IS DISTINCT FROM acct.collection_account_id))
      OR (acct.collection_account_id IS NULL AND NEW.collection_account_id IS NOT NULL) THEN
    RAISE EXCEPTION 'a bank account''s input is in its company, for that account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'bank_account';
  END IF;
  IF NEW.subscription_id IS NOT NULL THEN
    PERFORM 1 FROM subscriptions s
      WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id
        AND s.entity_id = NEW.entity_id
      FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'an input''s sale is one of its company''s'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
          DETAIL = 'sale';
    END IF;
  END IF;
  IF NEW.difference_ngn <> 0 THEN
    SELECT true, c.switched_off_at INTO v_found, v_off FROM ledger_account_companies c
      WHERE c.organization_id = NEW.organization_id AND c.entity_id = NEW.entity_id
        AND c.account_id = NEW.account_id;
    IF acct.archived_at IS NOT NULL OR v_found IS NOT TRUE OR v_off IS NOT NULL THEN
      RAISE EXCEPTION 'an input that moves naira is on an account live and on in its company'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
          DETAIL = 'account_unusable';
    END IF;
  END IF;
  SELECT f.currency::text AS currency, f.rate, f.source::text AS source, f.rate_date,
      f.withdrawn_at INTO r
    FROM fx_rates f WHERE f.organization_id = NEW.organization_id AND f.id = NEW.fx_rate_id
    FOR SHARE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF r.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'a withdrawn rate revalues nothing'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'rate_withdrawn';
  END IF;
  IF r.currency <> NEW.currency::text OR r.rate <> NEW.fx_rate
    OR r.source <> NEW.fx_rate_source::text OR r.rate_date <> NEW.fx_rate_date THEN
    RAISE EXCEPTION 'an input copies its rate''s currency, value, source and date'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'rate_copy';
  END IF;
  IF NEW.fx_rate_date > run.revalued_on THEN
    RAISE EXCEPTION 'a rate dated after the run can''t revalue it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluation_lines_check',
        DETAIL = 'rate_after';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER fx_revaluation_lines_check
  BEFORE INSERT ON fx_revaluation_lines
  FOR EACH ROW EXECUTE FUNCTION fx_revaluation_lines_check();
--> statement-breakpoint

-- At commit, a run has its entry and the entry says exactly what the inputs do (decision 0078):
-- its posting link (source `fx_revaluation` for a month-end, `opening_revaluation` for the start;
-- event and outcome `posted`) names an entry of the run's company, dated the run's date; its lines
-- are, as a multiset, one line per input whose difference isn't 0 (that account, currency and
-- dimensions, currency amount 0, the rate copied, naira |difference| on the side of its sign) plus
-- one naira line per currency whose net isn't 0, on the account the `fx_unrealised` role names
-- (`opening_balance_equity` for the start), for the opposite of that net; nothing else. The same
-- check runs for every entry of the two sources, so neither can commit without the other.
CREATE FUNCTION fx_revaluation_entry_check(p_org uuid, p_run uuid, p_entry uuid) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v record;
  e record;
  v_source text;
  v_offset uuid;
  v_missing bigint;
  v_extra bigint;
BEGIN
  SELECT r.entity_id, r.kind::text AS kind, r.revalued_on INTO v FROM fx_revaluations r
    WHERE r.organization_id = p_org AND r.id = p_run;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a revaluation entry names no revaluation run'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluations_posted', DETAIL = 'no_run';
  END IF;
  v_source := CASE v.kind WHEN 'start' THEN 'opening_revaluation' ELSE 'fx_revaluation' END;
  SELECT j.id, j.entity_id, j.entry_date, j.source_type::text AS source_type, j.source_id,
      j.event::text AS event INTO e
    FROM posting_links p
    JOIN journal_entries j ON j.organization_id = p.organization_id AND j.id = p.entry_id
    WHERE p.organization_id = p_org AND p.source_type::text = v_source AND p.source_id = p_run
      AND p.event::text = 'posted' AND p.outcome::text = 'posted';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'a revaluation run commits only with its posted entry'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluations_posted',
        DETAIL = 'no_entry';
  END IF;
  IF e.entity_id <> v.entity_id OR e.entry_date <> v.revalued_on OR e.source_type <> v_source
    OR e.source_id <> p_run OR e.event <> 'posted' OR (p_entry IS NOT NULL AND p_entry <> e.id)
  THEN
    RAISE EXCEPTION 'a revaluation''s entry is its run''s: same company, date and source'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluations_posted',
        DETAIL = 'entry_header';
  END IF;
  SELECT pr.account_id INTO v_offset FROM ledger_posting_roles pr
    WHERE pr.organization_id = p_org
      AND pr.role::text = CASE v.kind WHEN 'start' THEN 'opening_balance_equity'
        ELSE 'fx_unrealised' END;
  WITH changed AS (
    SELECT l.* FROM fx_revaluation_lines l
    WHERE l.organization_id = p_org AND l.revaluation_id = p_run AND l.difference_ngn <> 0
  ),
  expected AS (
    SELECT c.account_id, c.currency::text AS currency, 0::numeric AS currency_amount,
      c.fx_rate, c.fx_rate_source::text AS fx_rate_source, c.fx_rate_date, c.subscription_id,
      c.contact_id, c.project_id, NULL::uuid AS phase_id, NULL::uuid AS counterparty_entity_id,
      c.collection_account_id, greatest(c.difference_ngn, 0) AS debit,
      greatest(-c.difference_ngn, 0) AS credit
    FROM changed c
    UNION ALL
    SELECT v_offset, 'NGN', -n.net, NULL::numeric, NULL::text, NULL::date, NULL::uuid,
      NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid, greatest(-n.net, 0),
      greatest(n.net, 0)
    FROM (SELECT c.currency, sum(c.difference_ngn) AS net FROM changed c GROUP BY c.currency) n
    WHERE n.net <> 0
  ),
  actual AS (
    SELECT j.account_id, j.currency::text, j.currency_amount, j.fx_rate,
      j.fx_rate_source::text, j.fx_rate_date, j.subscription_id, j.contact_id, j.project_id,
      j.phase_id, j.counterparty_entity_id, j.collection_account_id, j.debit, j.credit
    FROM journal_lines j WHERE j.organization_id = p_org AND j.entry_id = e.id
  )
  SELECT (SELECT count(*) FROM (SELECT * FROM expected EXCEPT ALL SELECT * FROM actual) m),
      (SELECT count(*) FROM (SELECT * FROM actual EXCEPT ALL SELECT * FROM expected) x)
    INTO v_missing, v_extra;
  IF v_missing > 0 OR v_extra > 0 THEN
    RAISE EXCEPTION 'a revaluation''s entry lines are exactly its changed inputs and their offsets (% missing, % extra)',
      v_missing, v_extra
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fx_revaluations_posted',
        DETAIL = 'entry_lines';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION fx_revaluations_posted() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'fx_revaluations' THEN
    PERFORM fx_revaluation_entry_check(NEW.organization_id, NEW.id, NULL);
  ELSE
    PERFORM fx_revaluation_entry_check(NEW.organization_id, NEW.source_id, NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER fx_revaluations_posted
  AFTER INSERT ON fx_revaluations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION fx_revaluations_posted();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_revaluation
  AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.source_type::text IN ('fx_revaluation', 'opening_revaluation'))
  EXECUTE FUNCTION fx_revaluations_posted();
