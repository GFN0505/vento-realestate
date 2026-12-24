-- Finance slice 2 PR 1 (plan §2–§3; decisions 0056, 0057, 0059, 0060, 0065 and 0066): the ledger's
-- guards. The services check first; these keep a raw write or a forgotten path from breaking the
-- books. The production app connects as vento_app, never the tables' owner, and these are
-- triggers, not grants, so they hold for every writer that isn't a superuser. Each function pins
-- its search_path, raises check_violation naming its guard in CONSTRAINT (isGuardViolation tells
-- them apart), compares enums as text where it compares to literals, and reads only rows of NEW's
-- (or OLD's) organization.

-- Entries, lines and posting links are never changed or removed (0056): a mistake is corrected by
-- a reversal through its source, or by a manual journal.
CREATE FUNCTION ledger_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'the ledger is append-only: % on % is refused, post a reversal instead',
    TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_append_only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_append_only
  BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER journal_lines_append_only
  BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER posting_links_append_only
  BEFORE UPDATE OR DELETE ON posting_links
  FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER journal_entries_no_truncate
  BEFORE TRUNCATE ON journal_entries
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER journal_lines_no_truncate
  BEFORE TRUNCATE ON journal_lines
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER posting_links_no_truncate
  BEFORE TRUNCATE ON posting_links
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only();
--> statement-breakpoint

-- At commit, an entry has exactly `line_count` lines (at least two) and its debits equal its
-- credits, summed as unbounded numeric. The header's `line_count` seals it: positions are unique
-- per entry and never above `line_count`, so once an entry has committed with all its lines no
-- line can be added to it later. The entry's own check covers every line written with it; a line
-- runs the full check only when it is the last position (once per entry, not once per line, so a
-- 500-line opening journal sums its lines once or twice, not 500 times).
CREATE FUNCTION journal_entries_balanced() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_org uuid := NEW.organization_id;
  v_entry uuid;
  v_expected integer;
  v_lines integer;
  v_debit numeric;
  v_credit numeric;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    v_entry := NEW.id;
    v_expected := NEW.line_count;
  ELSE
    v_entry := NEW.entry_id;
    SELECT e.line_count INTO v_expected FROM journal_entries e
      WHERE e.organization_id = v_org AND e.id = v_entry;
    IF NEW.position > v_expected THEN
      RAISE EXCEPTION 'a journal entry takes no lines beyond its line count'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_entries_balanced';
    END IF;
    IF NEW.position <> v_expected THEN
      RETURN NULL;
    END IF;
  END IF;
  SELECT count(*), coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0)
    INTO v_lines, v_debit, v_credit
    FROM journal_lines l WHERE l.organization_id = v_org AND l.entry_id = v_entry;
  IF v_lines <> v_expected OR v_lines < 2 OR v_debit <> v_credit THEN
    RAISE EXCEPTION 'a journal entry must balance with exactly its % lines (has %, debits %, credits %)',
      v_expected, v_lines, v_debit, v_credit
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_entries_balanced';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_balanced
  AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION journal_entries_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_lines_balanced
  AFTER INSERT ON journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION journal_entries_balanced();
--> statement-breakpoint

-- A line posts only to an account that isn't archived and is on in the line's company; a bank
-- account's own ledger account (1100-01) only in that account's company and naming that account;
-- with every dimension the account requires. The subscription and contact have no foreign key
-- (decision 0066, so a register import's Undo can still delete them after posting its mirror):
-- this checks them instead, the subscription in the line's organization and company, the contact
-- in its organization. A missing account or activation is left to the foreign keys.
--
-- Lock rules (no per-line FOR SHARE on accounts: 2200 is on every receipt, and a share lock per
-- line would churn multixacts on the busiest rows). The account checks below read without a lock,
-- so the writers that could race them serialise instead:
--   * archiving an account or switching it off (PR 4's chart service) takes
--     `books_settings … FOR UPDATE` for every affected company first, which waits for postings in
--     flight (journal_entries_open holds those rows FOR SHARE) and makes later postings wait;
--   * mapping a posting role and archiving or switching off an account serialise on
--     `ledger_charts … FOR UPDATE` (as bank-children.ts does), so a role can't land on an account
--     being archived;
--   * a register import's Undo (PR 3) re-checks for journal lines on its sales and contacts after
--     taking its delete lock, and posts the mirror first (0066).
CREATE FUNCTION journal_lines_valid() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  acct record;
  v_off timestamptz;
BEGIN
  SELECT a.archived_at, a.entity_id, a.collection_account_id, a.required_dimensions INTO acct
    FROM ledger_accounts a WHERE a.organization_id = NEW.organization_id AND a.id = NEW.account_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF acct.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'an archived account takes no lines'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
  END IF;
  SELECT c.switched_off_at INTO v_off FROM ledger_account_companies c
    WHERE c.organization_id = NEW.organization_id AND c.entity_id = NEW.entity_id
      AND c.account_id = NEW.account_id;
  IF v_off IS NOT NULL THEN
    RAISE EXCEPTION 'this account is switched off in this company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
  END IF;
  IF acct.collection_account_id IS NOT NULL AND (acct.entity_id <> NEW.entity_id
      OR NEW.collection_account_id IS DISTINCT FROM acct.collection_account_id) THEN
    RAISE EXCEPTION 'a bank account''s ledger account posts only in its company, for that account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(acct.required_dimensions) d
    WHERE CASE d::text
      WHEN 'project' THEN NEW.project_id
      WHEN 'phase' THEN NEW.phase_id
      WHEN 'subscription' THEN NEW.subscription_id
      WHEN 'contact' THEN NEW.contact_id
      WHEN 'counterparty_entity' THEN NEW.counterparty_entity_id
      WHEN 'bank_account' THEN NEW.collection_account_id
    END IS NULL)
  THEN
    RAISE EXCEPTION 'this account needs a dimension the line doesn''t have'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
  END IF;
  -- FOR KEY SHARE, as a foreign key would: a concurrent delete of the sale or contact (only a
  -- register import's Undo deletes them, decision 0066) waits for this posting to commit, so
  -- Undo's re-check for lines after taking its delete lock sees it.
  IF NEW.subscription_id IS NOT NULL THEN
    PERFORM 1 FROM subscriptions s
      WHERE s.organization_id = NEW.organization_id AND s.id = NEW.subscription_id
        AND s.entity_id = NEW.entity_id
      FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a line''s sale must be one of its company''s'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
    END IF;
  END IF;
  IF NEW.contact_id IS NOT NULL THEN
    PERFORM 1 FROM contacts c
      WHERE c.organization_id = NEW.organization_id AND c.id = NEW.contact_id
      FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'a line''s contact must be in its organization'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_lines_valid
  BEFORE INSERT ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION journal_lines_valid();
--> statement-breakpoint

-- At commit, a reversal (`reverses_entry_id` set) mirrors its original line for line: same
-- company (also the composite key), same source record, same line count, and at each position the
-- same account, currency, rate, rate source and date and dimensions, with debit and credit
-- swapped and the currency amount negated. A reversal is never itself reversed, and an entry is
-- reversed at most once (the unique index).
CREATE FUNCTION journal_entries_reversal() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  orig journal_entries%ROWTYPE;
  v_matched integer;
BEGIN
  SELECT * INTO orig FROM journal_entries e
    WHERE e.organization_id = NEW.organization_id AND e.id = NEW.reverses_entry_id;
  IF orig.id IS NULL OR orig.entity_id <> NEW.entity_id OR orig.reverses_entry_id IS NOT NULL
    OR orig.source_type <> NEW.source_type OR orig.source_id <> NEW.source_id
    OR orig.line_count <> NEW.line_count
  THEN
    RAISE EXCEPTION 'a reversal mirrors one original entry of the same record and company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_entries_reversal';
  END IF;
  SELECT count(*) INTO v_matched
    FROM journal_lines o
    JOIN journal_lines r ON r.organization_id = o.organization_id AND r.entry_id = NEW.id
      AND r.position = o.position
    WHERE o.organization_id = NEW.organization_id AND o.entry_id = orig.id
      AND r.account_id = o.account_id
      AND r.debit = o.credit AND r.credit = o.debit
      AND r.currency = o.currency AND r.currency_amount = -o.currency_amount
      AND r.fx_rate IS NOT DISTINCT FROM o.fx_rate
      AND r.fx_rate_source IS NOT DISTINCT FROM o.fx_rate_source
      AND r.fx_rate_date IS NOT DISTINCT FROM o.fx_rate_date
      AND r.project_id IS NOT DISTINCT FROM o.project_id
      AND r.phase_id IS NOT DISTINCT FROM o.phase_id
      AND r.subscription_id IS NOT DISTINCT FROM o.subscription_id
      AND r.contact_id IS NOT DISTINCT FROM o.contact_id
      AND r.counterparty_entity_id IS NOT DISTINCT FROM o.counterparty_entity_id
      AND r.collection_account_id IS NOT DISTINCT FROM o.collection_account_id;
  IF v_matched <> orig.line_count THEN
    RAISE EXCEPTION 'a reversal mirrors its original line for line'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_entries_reversal';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_reversal
  AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.reverses_entry_id IS NOT NULL)
  EXECUTE FUNCTION journal_entries_reversal();
--> statement-breakpoint

-- An entry posts only into open books (decisions 0057 and 0063): the company's books have
-- started, the date is after `locked_through`, and after the start date, except opening balances
-- and opening positions, which are dated exactly the start date. Reads the books row FOR SHARE, so
-- a month being locked waits for postings in flight and a posting waits for a lock in flight.
CREATE FUNCTION journal_entries_open() RETURNS trigger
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
  IF NEW.source_type::text IN ('opening_balance', 'opening_position') THEN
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
CREATE TRIGGER journal_entries_open
  BEFORE INSERT ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION journal_entries_open();
--> statement-breakpoint

-- Accounts are archived, never deleted (0059). What an account is (control, revalues, currency,
-- its bank account and company, from the template) never changes; its code, class, subtype and
-- parent stay put once any line names it. Its name, required dimensions and archiving can change.
CREATE FUNCTION ledger_accounts_frozen() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ledger accounts are archived, never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_accounts_frozen';
  END IF;
  IF NEW.id <> OLD.id OR NEW.organization_id <> OLD.organization_id
    OR NEW.is_control <> OLD.is_control OR NEW.revalues <> OLD.revalues
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.collection_account_id IS DISTINCT FROM OLD.collection_account_id
    OR NEW.from_template <> OLD.from_template
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.created_at <> OLD.created_at
  THEN
    RAISE EXCEPTION 'what a ledger account is never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_accounts_frozen';
  END IF;
  IF (NEW.code <> OLD.code OR NEW.class <> OLD.class OR NEW.subtype <> OLD.subtype
      OR NEW.parent_id IS DISTINCT FROM OLD.parent_id)
    AND EXISTS (SELECT 1 FROM journal_lines l
      WHERE l.organization_id = OLD.organization_id AND l.account_id = OLD.id)
  THEN
    RAISE EXCEPTION 'a used account keeps its code, class, type and parent'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_accounts_frozen';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_accounts_frozen
  BEFORE UPDATE OR DELETE ON ledger_accounts
  FOR EACH ROW EXECUTE FUNCTION ledger_accounts_frozen();
--> statement-breakpoint

-- A posting role's account stays usable everywhere (0059): it can't be archived, or switched off
-- in any company, while a role maps to it; a role is never mapped to an archived or switched-off
-- account. Activations and roles are never deleted (lines and postings depend on them); an
-- activation keeps its company and account, a role its organization and name.
CREATE FUNCTION ledger_roles_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_account uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are kept, never deleted', TG_TABLE_NAME
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_roles_kept';
  END IF;
  IF TG_TABLE_NAME = 'ledger_posting_roles' THEN
    IF TG_OP = 'UPDATE' AND (NEW.organization_id <> OLD.organization_id OR NEW.role <> OLD.role) THEN
      RAISE EXCEPTION 'a posting role keeps its organization and name'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_roles_kept';
    END IF;
    IF EXISTS (SELECT 1 FROM ledger_accounts a
        WHERE a.organization_id = NEW.organization_id AND a.id = NEW.account_id
          AND a.archived_at IS NOT NULL)
      OR EXISTS (SELECT 1 FROM ledger_account_companies c
        WHERE c.organization_id = NEW.organization_id AND c.account_id = NEW.account_id
          AND c.switched_off_at IS NOT NULL)
    THEN
      RAISE EXCEPTION 'a posting role maps only to an account that is on everywhere'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_roles_kept';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'ledger_account_companies' THEN
    IF NEW.organization_id <> OLD.organization_id OR NEW.entity_id <> OLD.entity_id
      OR NEW.account_id <> OLD.account_id
    THEN
      RAISE EXCEPTION 'an account''s activation keeps its company and account'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_roles_kept';
    END IF;
    IF OLD.switched_off_at IS NOT NULL OR NEW.switched_off_at IS NULL THEN
      RETURN NEW;
    END IF;
    v_account := NEW.account_id;
  ELSE
    -- ledger_accounts, only when archiving (the trigger's WHEN).
    v_account := NEW.id;
  END IF;
  IF EXISTS (SELECT 1 FROM ledger_posting_roles r
    WHERE r.organization_id = NEW.organization_id AND r.account_id = v_account)
  THEN
    RAISE EXCEPTION 'Vento posts to this account, so it stays on'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_roles_kept';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_accounts_role_kept
  BEFORE UPDATE ON ledger_accounts
  FOR EACH ROW
  WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
  EXECUTE FUNCTION ledger_roles_kept();
--> statement-breakpoint
CREATE TRIGGER ledger_account_companies_kept
  BEFORE UPDATE OR DELETE ON ledger_account_companies
  FOR EACH ROW EXECUTE FUNCTION ledger_roles_kept();
--> statement-breakpoint
CREATE TRIGGER ledger_posting_roles_kept
  BEFORE INSERT OR UPDATE OR DELETE ON ledger_posting_roles
  FOR EACH ROW EXECUTE FUNCTION ledger_roles_kept();
--> statement-breakpoint

-- The chart row is the organization's one copy of the template and the setup lock: kept, and
-- never moved to another organization or template version.
CREATE FUNCTION ledger_chart_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.organization_id <> OLD.organization_id
    OR NEW.template_version <> OLD.template_version
  THEN
    RAISE EXCEPTION 'an organization''s chart is kept as it was copied'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_chart_kept';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_charts_kept
  BEFORE UPDATE OR DELETE ON ledger_charts
  FOR EACH ROW EXECUTE FUNCTION ledger_chart_kept();
--> statement-breakpoint

-- Once a company's books have started, its start date and the opening's sending stay as they were
-- approved, and the start never clears (0057). The books row is never deleted and keeps its
-- company. Before the start, slice 3's draft can change freely.
CREATE FUNCTION books_settings_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.organization_id <> OLD.organization_id
    OR NEW.entity_id <> OLD.entity_id
  THEN
    RAISE EXCEPTION 'a company''s books row is kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'books_settings_flow';
  END IF;
  IF OLD.started_at IS NOT NULL AND (NEW.started_at IS DISTINCT FROM OLD.started_at
    OR NEW.ledger_start_on IS DISTINCT FROM OLD.ledger_start_on
    OR NEW.opening_sent_at IS DISTINCT FROM OLD.opening_sent_at)
  THEN
    RAISE EXCEPTION 'started books keep their start date'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'books_settings_flow';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER books_settings_flow
  BEFORE UPDATE OR DELETE ON books_settings
  FOR EACH ROW EXECUTE FUNCTION books_settings_flow();
--> statement-breakpoint

-- Per-company numbers (0065) are never handed out twice, as record_counters_forward (0021) keeps
-- the organization's: a counter only moves up, keeps its company and kind, and is never removed.
CREATE FUNCTION entity_record_counters_forward() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- Its own branch: a statement-level TRUNCATE trigger has no NEW or OLD to read.
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'a company''s record counter is never removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'entity_record_counters_forward';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.last_value < OLD.last_value
  THEN
    RAISE EXCEPTION 'a company''s record counter only moves forward'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'entity_record_counters_forward';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER entity_record_counters_forward
  BEFORE UPDATE OR DELETE ON entity_record_counters
  FOR EACH ROW EXECUTE FUNCTION entity_record_counters_forward();
--> statement-breakpoint
CREATE TRIGGER entity_record_counters_no_truncate
  BEFORE TRUNCATE ON entity_record_counters
  FOR EACH STATEMENT EXECUTE FUNCTION entity_record_counters_forward();
--> statement-breakpoint

-- TRUNCATE skips row triggers, so the chart's tables refuse it outright.
CREATE FUNCTION ledger_no_truncate() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% is never truncated', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_no_truncate';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_charts_no_truncate
  BEFORE TRUNCATE ON ledger_charts
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_no_truncate();
--> statement-breakpoint
CREATE TRIGGER ledger_accounts_no_truncate
  BEFORE TRUNCATE ON ledger_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_no_truncate();
--> statement-breakpoint
CREATE TRIGGER ledger_account_companies_no_truncate
  BEFORE TRUNCATE ON ledger_account_companies
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_no_truncate();
--> statement-breakpoint
CREATE TRIGGER ledger_posting_roles_no_truncate
  BEFORE TRUNCATE ON ledger_posting_roles
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_no_truncate();
--> statement-breakpoint
CREATE TRIGGER books_settings_no_truncate
  BEFORE TRUNCATE ON books_settings
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_no_truncate();
--> statement-breakpoint

-- Idempotent (decision 0060): full Accounting for the Owner, Admin and Finance built-in roles in
-- every organization that exists now; new organizations get it at sign-up (syncSystemRoles reads
-- DEFAULT_ROLES). Custom roles and Viewer get none. The three roles already require two-step,
-- which Accounting above View now needs too. As in 0024 and 0043: one statement, each role's
-- version bumped, and the change in the organization's audit trail by "System" (the event reads
-- role_permissions as before the insert, so `before` is no Accounting). Actions sort in enum
-- order (view … approve). 0088 committed the enum value, so it can be used here. Grouped once
-- (`gained`), not looked up per role: a correlated read of a CTE rescans it for every row.
WITH added AS (
  INSERT INTO role_permissions (organization_id, role_id, module, action)
  SELECT r.organization_id, r.id, 'accounting', a.action
  FROM roles r
  CROSS JOIN unnest(ARRAY['view', 'create', 'edit', 'delete', 'export', 'approve']::permission_action[])
    AS a(action)
  WHERE r.key IN ('owner', 'admin', 'finance') AND r.is_system
  ON CONFLICT (role_id, module, action) DO NOTHING
  RETURNING role_id, action
),
bumped AS (
  UPDATE roles r SET version = r.version + 1, updated_at = now()
  WHERE r.id IN (SELECT role_id FROM added)
  RETURNING r.id, r.organization_id, r.name, r.version
),
gained AS (
  SELECT x.role_id, jsonb_agg(x.action ORDER BY x.action) AS actions
  FROM added x GROUP BY x.role_id
),
was AS (
  SELECT b.id, g.actions AS gained, coalesce((
    SELECT jsonb_agg(rp.action ORDER BY rp.action)
    FROM role_permissions rp
    WHERE rp.role_id = b.id AND rp.module = 'accounting'
  ), '[]'::jsonb) AS actions
  FROM bumped b JOIN gained g ON g.role_id = b.id
)
INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
  target_id, target_label, before, after, metadata)
SELECT b.organization_id, NULL, 'System', 'role.updated', 'role', b.id, b.name,
  jsonb_build_object('permissions', jsonb_build_object('accounting', w.actions)),
  jsonb_build_object('permissions', jsonb_build_object('accounting', w.actions || w.gained)),
  jsonb_build_object(
    'version', b.version,
    'changes', jsonb_build_array(jsonb_build_object(
      'module', 'accounting', 'added', w.gained, 'removed', '[]'::jsonb)),
    'migration', '0090_ledger_guards')
FROM bumped b JOIN was w ON w.id = b.id;
