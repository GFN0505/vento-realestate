-- Finance slice 5 PR 1 (plan §3 `0100`, decision 0074): the guards for manual journals, the
-- intercompany requirement on every chart, and the default *Post a manual journal* rule. Each
-- function sets its search_path and raises check_violation naming its guard in CONSTRAINT
-- (isGuardViolation tells them apart); DETAIL says which rule, for tests and logs. The services
-- check first under the same locks, so these only stop a raw write or a forgotten path. The
-- check that a manual entry always carries its approval request (journal_entries_manual_approved)
-- is in the schema, so 0099 added it (NOT VALID, then VALIDATE, so the scan takes no lock that
-- blocks postings).
--
-- Not done here: ledger_charts.template_version stays as copied. 0090's ledger_chart_kept guard
-- refuses changing it, because it records which template the chart was copied from; the
-- intercompany backfill below brings those charts to v2's rule and audits each account changed.

-- A journal draft moves draft → sent → posted, back from sent to draft when its request ends
-- without posting, or from draft to discarded; posted and discarded drafts never change, and no
-- draft is ever deleted. Its company, key and maker never change. What it says (date,
-- description, reason, totals, who edited it) changes only while it is a draft; while sent, only
-- its request id may be filled in, once. A posted draft names the entry it posted.
CREATE FUNCTION journal_drafts_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'journal drafts are never removed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text <> 'draft' THEN
      RAISE EXCEPTION 'a journal starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'born_draft';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.organization_id <> OLD.organization_id OR NEW.entity_id <> OLD.entity_id
    OR NEW.client_key <> OLD.client_key OR NEW.created_by_user_id <> OLD.created_by_user_id
    OR NEW.created_at <> OLD.created_at
  THEN
    RAISE EXCEPTION 'a journal draft keeps its company, key and maker'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'identity';
  END IF;
  IF OLD.status::text IN ('posted', 'discarded') THEN
    RAISE EXCEPTION 'a posted or discarded journal draft never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'closed';
  END IF;
  IF (OLD.status::text, NEW.status::text) NOT IN (('draft', 'draft'), ('draft', 'sent'),
    ('draft', 'discarded'), ('sent', 'draft'), ('sent', 'sent'), ('sent', 'posted'))
  THEN
    RAISE EXCEPTION 'a journal moves draft, sent, posted (or back to draft from sent, or discarded)'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'status';
  END IF;
  IF OLD.status::text = 'sent' AND (NEW.entry_on <> OLD.entry_on
    OR NEW.description <> OLD.description OR NEW.reason IS DISTINCT FROM OLD.reason
    OR NEW.total_debits <> OLD.total_debits OR NEW.line_count <> OLD.line_count
    OR NEW.editor_user_ids <> OLD.editor_user_ids)
  THEN
    RAISE EXCEPTION 'a sent journal keeps what was sent'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'frozen';
  END IF;
  IF OLD.status::text = 'sent' AND NEW.status::text = 'sent' AND (
    NEW.sent_at IS DISTINCT FROM OLD.sent_at OR NEW.sent_by_user_id IS DISTINCT FROM OLD.sent_by_user_id
    OR (OLD.approval_request_id IS NOT NULL
      AND NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id))
  THEN
    RAISE EXCEPTION 'a sent journal keeps who sent it and its request'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'frozen';
  END IF;
  -- Posted names its own entry: this draft's (manual_journal, id, posted), in its company.
  IF NEW.status::text = 'posted' AND NOT EXISTS (
    SELECT 1 FROM journal_entries e
    WHERE e.organization_id = NEW.organization_id AND e.id = NEW.entry_id
      AND e.entity_id = NEW.entity_id AND e.source_type::text = 'manual_journal'
      AND e.source_id = NEW.id AND e.event::text = 'posted')
  THEN
    RAISE EXCEPTION 'a posted journal names the entry it posted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_drafts_flow', DETAIL = 'own_entry';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_drafts_flow
  BEFORE INSERT OR UPDATE OR DELETE ON journal_drafts
  FOR EACH ROW EXECUTE FUNCTION journal_drafts_flow();
--> statement-breakpoint
CREATE TRIGGER journal_drafts_no_truncate
  BEFORE TRUNCATE ON journal_drafts
  FOR EACH STATEMENT EXECUTE FUNCTION journal_drafts_flow();
--> statement-breakpoint

-- Draft lines change only while their draft is a draft. The draft is read FOR SHARE (not KEY
-- SHARE: sending is an UPDATE of a non-key column, which KEY SHARE wouldn't wait for), so a send
-- waits for an edit in flight and every later edit sees it sent. A line stays in its draft.
CREATE FUNCTION journal_draft_lines_draft() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_status text;
  r record;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'journal draft lines are never truncated'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_draft_lines_draft', DETAIL = 'kept';
  END IF;
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.organization_id <> OLD.organization_id
    OR NEW.entity_id <> OLD.entity_id OR NEW.draft_id <> OLD.draft_id)
  THEN
    RAISE EXCEPTION 'a journal line stays in its draft'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_draft_lines_draft', DETAIL = 'identity';
  END IF;
  SELECT d.status::text INTO v_status FROM journal_drafts d
    WHERE d.organization_id = r.organization_id AND d.id = r.draft_id
    FOR SHARE;
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'journal lines change only while their journal is a draft'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_draft_lines_draft', DETAIL = 'not_draft';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_draft_lines_draft
  BEFORE INSERT OR UPDATE OR DELETE ON journal_draft_lines
  FOR EACH ROW EXECUTE FUNCTION journal_draft_lines_draft();
--> statement-breakpoint
CREATE TRIGGER journal_draft_lines_no_truncate
  BEFORE TRUNCATE ON journal_draft_lines
  FOR EACH STATEMENT EXECUTE FUNCTION journal_draft_lines_draft();
--> statement-breakpoint

-- As 0091's, plus journal drafts: a draft is dated after the books' start and after any locked
-- month, on insert and whenever its date is set. Replaced in place: the existing triggers keep
-- calling it.
CREATE OR REPLACE FUNCTION ledger_source_open_check() RETURNS trigger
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
  ELSIF TG_TABLE_NAME = 'journal_drafts' THEN
    PERFORM ledger_source_open(NEW.organization_id, NEW.entity_id, NEW.entry_on, 'a journal');
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_drafts_ledger_open
  BEFORE INSERT OR UPDATE OF entry_on ON journal_drafts
  FOR EACH ROW
  WHEN (NEW.status = 'draft')
  EXECUTE FUNCTION ledger_source_open_check();
--> statement-breakpoint

-- The intercompany requirement (owner Q10, chart template v2): every account of subtype due from
-- or due to related companies needs the other company on its lines, in every chart, so
-- journal_lines_valid enforces it for every posting path from now on. Lines already posted are
-- untouched (the line guard runs on insert only); Between companies lists them as untagged. One
-- audit event per account changed, by System. Idempotent: an account that has it is left alone.
WITH changed AS (
  UPDATE ledger_accounts a
  SET required_dimensions = array_append(a.required_dimensions,
      'counterparty_entity'::ledger_dimension),
    version = a.version + 1,
    updated_at = now()
  WHERE a.subtype::text IN ('intercompany_receivable', 'intercompany_payable')
    AND NOT ('counterparty_entity'::ledger_dimension = ANY (a.required_dimensions))
  RETURNING a.organization_id, a.id, a.code, a.name, a.required_dimensions, a.version
)
INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
  target_id, target_label, before, after, metadata)
SELECT organization_id, NULL, 'System', 'finance.account.dimension_required', 'ledger_account',
  id, code || ' ' || name,
  jsonb_build_object('requiredDimensions',
    to_jsonb(array_remove(required_dimensions, 'counterparty_entity'::ledger_dimension)::text[])),
  jsonb_build_object('requiredDimensions', to_jsonb(required_dimensions::text[])),
  jsonb_build_object('version', version, 'migration', '0100_manual_journals_guards')
FROM changed;
--> statement-breakpoint

-- Idempotent: the default rule *Post a manual journal* (plan §3, §6; decision 0074), for every
-- organization with an active owner and no rule for the action yet: any amount, one step,
-- Finance or Owner, all companies. New organizations get it at sign-up (seedDefaultRules reads
-- the catalog). One statement, as 0093's.
WITH defaults AS MATERIALIZED (
  SELECT o.id AS organization_id, owner.member_id AS owner_member_id, uuidv7() AS rule_id,
    uuidv7() AS step_id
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'finance.journal.post'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'finance.journal.post', NULL, true, owner_member_id
  FROM defaults
),
new_steps AS (
  INSERT INTO approval_rule_steps (id, organization_id, rule_id, position)
  SELECT step_id, organization_id, rule_id, 1 FROM defaults
),
audited AS (
  INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
    target_id, target_label, after, metadata)
  SELECT organization_id, NULL, 'System', 'approval_rule.created', 'approval_rule', rule_id,
    'Post a manual journal',
    jsonb_build_object(
      'action', 'Post a manual journal',
      'when', 'Any amount',
      'approvedBy', 'Finance or Owner',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'finance.journal.post',
      'version', 1,
      'migration', '0100_manual_journals_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key IN ('finance', 'owner')
  AND r.is_system;
