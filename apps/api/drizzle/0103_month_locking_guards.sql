-- Finance slice 6 PR 1 (plan §3 `0103`, decision 0075): month locks move only with their record.
-- Each function sets its search_path and raises check_violation naming its guard in CONSTRAINT
-- (isGuardViolation tells them apart); DETAIL says which rule, for tests and logs. The services
-- write the record and the date together under the books row's FOR UPDATE, so these only stop a
-- raw write or a forgotten path. Nothing in production sets locked_through yet (pre-deploy check:
-- `select count(*) from books_settings where locked_through is not null` is 0).

-- A lock event is never changed or removed: the history is what an auditor reads.
CREATE FUNCTION period_locks_append_only() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'month lock events are never changed or removed'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'period_locks_append_only',
      DETAIL = lower(TG_OP);
END;
$$;
--> statement-breakpoint
CREATE TRIGGER period_locks_append_only
  BEFORE UPDATE OR DELETE ON period_locks
  FOR EACH ROW EXECUTE FUNCTION period_locks_append_only();
--> statement-breakpoint
CREATE TRIGGER period_locks_no_truncate
  BEFORE TRUNCATE ON period_locks
  FOR EACH STATEMENT EXECUTE FUNCTION period_locks_append_only();
--> statement-breakpoint

-- locked_through moves only with a period_locks row written in this transaction (created_at =
-- now(), which is the transaction's start) for this company, of the matching kind, with the same
-- before and after: forward (null → M, or M → a later M') is a lock, back (to null or an earlier
-- month-end) a reopen. A reopen's approval must be a *Reopen a month* request. A books row is born
-- unlocked: the event's foreign key needs the row first.
CREATE FUNCTION books_settings_lock_moves() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_kind text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.locked_through IS NOT NULL THEN
      RAISE EXCEPTION 'a company''s books start unlocked; lock them with a recorded lock'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'books_settings_lock_moves',
          DETAIL = 'born_locked';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.locked_through IS NOT DISTINCT FROM OLD.locked_through THEN
    RETURN NEW;
  END IF;
  IF OLD.locked_through IS NULL OR (NEW.locked_through IS NOT NULL
      AND NEW.locked_through > OLD.locked_through) THEN
    v_kind := 'locked';
  ELSE
    v_kind := 'reopened';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM period_locks p
    WHERE p.organization_id = NEW.organization_id AND p.entity_id = NEW.entity_id
      AND p.kind::text = v_kind
      AND p.previous_through IS NOT DISTINCT FROM OLD.locked_through
      AND p.through IS NOT DISTINCT FROM NEW.locked_through
      AND p.created_at = now()
      -- An approved reopen names a *Reopen a month* request, never another action's approval.
      AND (p.approval_request_id IS NULL OR EXISTS (
        SELECT 1 FROM approval_requests r
        WHERE r.organization_id = p.organization_id AND r.id = p.approval_request_id
          AND r.action_key = 'finance.period.reopen')))
  THEN
    RAISE EXCEPTION 'locked through moved from % to % without a recorded %',
      coalesce(OLD.locked_through::text, 'nothing'), coalesce(NEW.locked_through::text, 'nothing'),
      CASE v_kind WHEN 'locked' THEN 'lock' ELSE 'reopen' END
      USING ERRCODE = 'check_violation', CONSTRAINT = 'books_settings_lock_moves',
        DETAIL = v_kind;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER books_settings_lock_moves
  BEFORE INSERT OR UPDATE OF locked_through ON books_settings
  FOR EACH ROW EXECUTE FUNCTION books_settings_lock_moves();
--> statement-breakpoint

-- As 0093's, but HINT also carries the date typed ({"on": "2026-10-31", "company": "Victoria
-- Gardens Dev. Ltd", "date": "2026-10-15"}), so a refusal mapped from here gives the spec's words
-- ("October 2026 is locked for …"). Replaced in place: the triggers keep calling it.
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
        HINT = json_build_object('on', b.locked_through::text, 'company', b.company,
          'date', p_on::text)::text;
  END IF;
  IF b.opening_sent_at IS NOT NULL AND b.ledger_start_on IS NOT NULL
      AND p_on <= b.ledger_start_on THEN
    RAISE EXCEPTION '% dated % is before the books, which start after %',
      p_what, p_on, b.ledger_start_on
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_source_open',
        DETAIL = 'books_before_start',
        HINT = json_build_object('on', b.ledger_start_on::text, 'company', b.company,
          'date', p_on::text)::text;
  END IF;
END;
$$;
--> statement-breakpoint

-- Idempotent: the default rule *Reopen a month* (plan §3, §6; decision 0075), for every
-- organization with an active owner and no rule for the action yet: any amount (the action has
-- none), one step, Owner, all companies. New organizations get it at sign-up (seedDefaultRules
-- reads the catalog). One statement, as 0093's.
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'finance.period.reopen'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'finance.period.reopen', NULL, true, owner_member_id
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
    'Reopen a month',
    jsonb_build_object(
      'action', 'Reopen a month',
      'when', 'Any amount',
      'approvedBy', 'Owner',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'finance.period.reopen',
      'version', 1,
      'migration', '0103_month_locking_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.owner_step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key = 'owner' AND r.is_system;
