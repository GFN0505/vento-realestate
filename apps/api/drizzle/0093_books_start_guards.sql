-- Finance slice 3 PR 1 (plan §3 `0093`, decisions 0057, 0063, 0064 and 0068): the guards for
-- starting the books. Each function sets its search_path and raises check_violation naming its
-- guard in CONSTRAINT (isGuardViolation tells them apart); DETAIL says which rule, for tests and
-- logs. The services check first under the same locks, so these only stop a raw write or a
-- forgotten path.

-- An imported opening whose paid to date is inside the opening balances is undone with a fresh
-- entry (`undone_covered`, owner Q2), never a mirror: it names no original, so the mirror check
-- (journal_entries_mirror_names_original) already leaves it out. The pair is re-added NOT VALID
-- and then validated. The drizzle migrator runs every pending migration in one transaction, so
-- the ACCESS EXCLUSIVE lock the DROP and ADD take is held until that transaction commits,
-- validation included: journal_entries is unreadable and unwritable for the whole deploy step.
-- The split only lets the scan run under VALIDATE's weaker lock if this file is ever run on its
-- own. Same text as the schema's (SOURCE_EVENT_PAIRS), so drizzle sees no drift.
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_event" CHECK (("journal_entries"."source_type"::text, "journal_entries"."event"::text) in (('receipt', 'recorded'), ('receipt', 'reversed'), ('receipt', 'reversed_covered'), ('refund', 'due'), ('refund_payment', 'paid'), ('grn', 'received'), ('grn', 'reversed'), ('grn', 'reversed_covered'), ('opening_position', 'imported'), ('opening_position', 'undone'), ('opening_position', 'undone_covered'), ('opening_balance', 'posted'), ('manual_journal', 'posted'), ('manual_journal', 'reversed'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "journal_entries" VALIDATE CONSTRAINT "journal_entries_source_event";
--> statement-breakpoint

-- A round of opening balances moves draft → sent → posted, or back from sent to draft when its
-- request ends without posting. Round 1 is the only round before the books start, and is born a
-- draft; a later round (an adjustment) is born only once the books have started and the round
-- before it posted. Company, round and the frozen figures never change while it waits; a posted
-- round never changes at all, and no round is ever deleted.
CREATE FUNCTION opening_balances_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_started timestamptz;
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'opening balances are never removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balances_flow', DETAIL = 'kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text <> 'draft' THEN
      RAISE EXCEPTION 'opening balances start as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balances_flow', DETAIL = 'born_draft';
    END IF;
    SELECT s.started_at INTO v_started FROM books_settings s
      WHERE s.organization_id = NEW.organization_id AND s.entity_id = NEW.entity_id
      FOR SHARE;
    IF NEW.round = 1 AND v_started IS NOT NULL THEN
      RAISE EXCEPTION 'the books have started: later opening balances are adjustments'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balances_flow', DETAIL = 'round';
    END IF;
    IF NEW.round > 1 AND (v_started IS NULL OR NOT EXISTS (SELECT 1 FROM opening_balances o
        WHERE o.organization_id = NEW.organization_id AND o.entity_id = NEW.entity_id
          AND o.round = NEW.round - 1 AND o.status::text = 'posted'))
    THEN
      RAISE EXCEPTION 'an adjustment follows a posted round, once the books have started'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balances_flow', DETAIL = 'round';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.organization_id <> OLD.organization_id OR NEW.entity_id <> OLD.entity_id
    OR NEW.round <> OLD.round
  THEN
    RAISE EXCEPTION 'opening balances keep their company and round'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balances_flow', DETAIL = 'identity';
  END IF;
  IF OLD.status::text = 'posted' THEN
    RAISE EXCEPTION 'posted opening balances never change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balances_flow', DETAIL = 'posted';
  END IF;
  IF (OLD.status::text, NEW.status::text) NOT IN (('draft', 'draft'), ('draft', 'sent'),
    ('sent', 'draft'), ('sent', 'sent'), ('sent', 'posted'))
  THEN
    RAISE EXCEPTION 'opening balances move draft, sent, posted (or back to draft from sent)'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balances_flow', DETAIL = 'status';
  END IF;
  IF OLD.status::text = 'sent' AND NEW.status::text <> 'draft' AND (
    NEW.start_on IS DISTINCT FROM OLD.start_on OR NEW.fingerprint IS DISTINCT FROM OLD.fingerprint
    OR NEW.counted_grn_ids IS DISTINCT FROM OLD.counted_grn_ids
    OR NEW.total_debits IS DISTINCT FROM OLD.total_debits OR NEW.sent_at IS DISTINCT FROM OLD.sent_at
    OR NEW.sent_by_user_id IS DISTINCT FROM OLD.sent_by_user_id
    OR (OLD.approval_request_id IS NOT NULL
      AND NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id))
  THEN
    RAISE EXCEPTION 'sent opening balances keep what was sent'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balances_flow', DETAIL = 'frozen';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER opening_balances_flow
  BEFORE INSERT OR UPDATE OR DELETE ON opening_balances
  FOR EACH ROW EXECUTE FUNCTION opening_balances_flow();
--> statement-breakpoint
CREATE TRIGGER opening_balances_no_truncate
  BEFORE TRUNCATE ON opening_balances
  FOR EACH STATEMENT EXECUTE FUNCTION opening_balances_flow();
--> statement-breakpoint

-- Typed lines change only while their round is a draft: the round is read FOR SHARE, so a send
-- (which takes it FOR UPDATE) waits for an edit in flight and every later edit sees it sent. A
-- line stays in its round. It is on an account that is on in the company, not archived, and not
-- a control account (owner Q5: the four worked-out accounts, trade payables, Paystack clearing
-- and anything under one); in the account's own currency (NGN, or a foreign bank account's); with
-- every dimension the account requires that a typed line can carry (project, other company; a
-- bank account's own ledger account names its bank account by itself). Others are refused: a
-- typed line can't name a sale, buyer or phase.
CREATE FUNCTION opening_balance_lines_draft() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_status text;
  acct record;
  v_off timestamptz;
  r record;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'opening balance lines are never truncated'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'kept';
  END IF;
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.organization_id <> OLD.organization_id
    OR NEW.entity_id <> OLD.entity_id OR NEW.opening_id <> OLD.opening_id)
  THEN
    RAISE EXCEPTION 'an opening line stays in its round'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'identity';
  END IF;
  SELECT o.status::text INTO v_status FROM opening_balances o
    WHERE o.organization_id = r.organization_id AND o.id = r.opening_id
    FOR SHARE;
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'opening lines change only while their round is a draft'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'not_draft';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  SELECT a.is_control OR coalesce(p.is_control, false) AS control, a.archived_at, a.currency,
    a.entity_id, a.collection_account_id, a.required_dimensions INTO acct
    FROM ledger_accounts a
    LEFT JOIN ledger_accounts p ON p.organization_id = a.organization_id AND p.id = a.parent_id
    WHERE a.organization_id = NEW.organization_id AND a.id = NEW.account_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF acct.control THEN
    RAISE EXCEPTION 'a control account is posted by Vento Real Estate, never typed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'control_account';
  END IF;
  SELECT c.switched_off_at INTO v_off FROM ledger_account_companies c
    WHERE c.organization_id = NEW.organization_id AND c.entity_id = NEW.entity_id
      AND c.account_id = NEW.account_id;
  IF acct.archived_at IS NOT NULL OR v_off IS NOT NULL
    OR (acct.collection_account_id IS NOT NULL AND acct.entity_id <> NEW.entity_id)
  THEN
    RAISE EXCEPTION 'this account is archived, switched off or another company''s'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'account_off';
  END IF;
  IF NEW.currency <> coalesce(acct.currency, 'NGN') THEN
    RAISE EXCEPTION 'an opening line is in its account''s currency'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'currency';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(acct.required_dimensions) d
    WHERE CASE d::text
      WHEN 'project' THEN NEW.project_id IS NULL
      WHEN 'counterparty_entity' THEN NEW.counterparty_entity_id IS NULL
      WHEN 'bank_account' THEN acct.collection_account_id IS NULL
      ELSE true
    END)
  THEN
    RAISE EXCEPTION 'this account needs a dimension the line doesn''t have'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_lines_draft', DETAIL = 'dimension';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER opening_balance_lines_draft
  BEFORE INSERT OR UPDATE OR DELETE ON opening_balance_lines
  FOR EACH ROW EXECUTE FUNCTION opening_balance_lines_draft();
--> statement-breakpoint
CREATE TRIGGER opening_balance_lines_no_truncate
  BEFORE TRUNCATE ON opening_balance_lines
  FOR EACH STATEMENT EXECUTE FUNCTION opening_balance_lines_draft();
--> statement-breakpoint

-- As 0090's, plus: the start date is fixed while the opening balances are sent (and for ever once
-- started), and the catch-up's progress only moves forward: done and total never drop, and its
-- start and finish, once set, never change or clear.
CREATE OR REPLACE FUNCTION books_settings_flow() RETURNS trigger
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
  IF OLD.opening_sent_at IS NOT NULL AND NEW.ledger_start_on IS DISTINCT FROM OLD.ledger_start_on THEN
    RAISE EXCEPTION 'the start date is fixed while the opening balances are sent'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'books_settings_flow', DETAIL = 'start_frozen';
  END IF;
  IF NEW.catch_up_done < OLD.catch_up_done
    OR (OLD.catch_up_total IS NOT NULL
      AND (NEW.catch_up_total IS NULL OR NEW.catch_up_total < OLD.catch_up_total))
    OR (OLD.catch_up_started_at IS NOT NULL
      AND NEW.catch_up_started_at IS DISTINCT FROM OLD.catch_up_started_at)
    OR (OLD.catch_up_finished_at IS NOT NULL
      AND NEW.catch_up_finished_at IS DISTINCT FROM OLD.catch_up_finished_at)
  THEN
    RAISE EXCEPTION 'the catch-up only moves forward'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'books_settings_flow', DETAIL = 'catch_up';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- As 0091's, but HINT is JSON naming the day and the company ({"on": "2026-11-30", "company":
-- "Victoria Gardens Dev. Ltd"}), so a refusal mapped from here reads like the service's. Replaced
-- in place: the triggers keep calling it.
CREATE OR REPLACE FUNCTION ledger_source_open(p_org uuid, p_entity uuid, p_on date, p_what text)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  b record;
BEGIN
  SELECT s.ledger_start_on, s.opening_sent_at, s.locked_through, e.name AS company INTO b
    FROM books_settings s
    JOIN entities e ON e.organization_id = s.organization_id AND e.id = s.entity_id
    WHERE s.organization_id = p_org AND s.entity_id = p_entity
    FOR SHARE OF s;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF b.locked_through IS NOT NULL AND p_on <= b.locked_through THEN
    RAISE EXCEPTION '% dated % is in a locked month: the books are locked through %',
      p_what, p_on, b.locked_through
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_source_open',
        DETAIL = 'books_locked',
        HINT = json_build_object('on', b.locked_through::text, 'company', b.company)::text;
  END IF;
  IF b.opening_sent_at IS NOT NULL AND b.ledger_start_on IS NOT NULL
      AND p_on <= b.ledger_start_on THEN
    RAISE EXCEPTION '% dated % is before the books, which start after %',
      p_what, p_on, b.ledger_start_on
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_source_open',
        DETAIL = 'books_before_start',
        HINT = json_build_object('on', b.ledger_start_on::text, 'company', b.company)::text;
  END IF;
END;
$$;
--> statement-breakpoint

-- Idempotent: the default rule *Post opening balances* (plan §3, §7; decision 0057), for every
-- organization with an active owner and no rule for the action yet: any amount, one step, Owner,
-- all companies. New organizations get it at sign-up (seedDefaultRules reads the catalog). One
-- statement, as 0087's.
WITH defaults AS MATERIALIZED (
  SELECT o.id AS organization_id, owner.member_id AS owner_member_id, uuidv7() AS rule_id,
    uuidv7() AS owner_step_id
  FROM organizations o
  JOIN LATERAL (
    SELECT m.id AS member_id FROM members m
    JOIN roles r ON r.id = m.role_id AND r.organization_id = m.organization_id
    WHERE m.organization_id = o.id AND m.status = 'active' AND r.key = 'owner'
    ORDER BY m.joined_at, m.id
    LIMIT 1
  ) owner ON true
  WHERE NOT EXISTS (
    SELECT 1 FROM approval_rules ar
    WHERE ar.organization_id = o.id AND ar.action_key = 'finance.opening_balances.post'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'finance.opening_balances.post', NULL, true, owner_member_id
  FROM defaults
),
new_steps AS (
  INSERT INTO approval_rule_steps (id, organization_id, rule_id, position)
  SELECT owner_step_id, organization_id, rule_id, 1 FROM defaults
),
audited AS (
  INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
    target_id, target_label, after, metadata)
  SELECT organization_id, NULL, 'System', 'approval_rule.created', 'approval_rule', rule_id,
    'Post opening balances',
    jsonb_build_object(
      'action', 'Post opening balances',
      'when', 'Any amount',
      'approvedBy', 'Owner',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'finance.opening_balances.post',
      'version', 1,
      'migration', '0093_books_start_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.owner_step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key = 'owner' AND r.is_system;
