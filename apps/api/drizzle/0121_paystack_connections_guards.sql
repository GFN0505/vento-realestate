-- Finance slice 11 PR 2 (plan §3 "0121"; decisions 0061, 0087): the guards on Paystack
-- connections and the events Paystack sends, 1180 refusing direct lines, and the default rule
-- *Connect or change Paystack*. The app connects as the table owner, so triggers, not grants,
-- keep these; every function pins its search_path (0057's rule) and raises check_violation naming
-- itself in CONSTRAINT. Tables are new and empty; one rule row per organization.

-- 1. paystack_connections_flow. A connection is born pending with its sealed key and nothing of
--    an approval; it moves only pending → live | cancelled and live → replaced | disconnected.
--    Its company, mode, key's last 4, preparer, creation and lineage (`account_ref`, the
--    webhook address) never change. While pending only the request fields (once), the
--    decision's fields (with live or cancelled) and rotation move; while live only the settlement account, the flag, the DVA
--    findings and the version (and the end, with replaced or disconnected); after that, nothing
--    but rotation. The sealed key changes only by rotation (ciphertext, key id and hash together,
--    under a new key id, on any row still holding one) or by the wipe that cancels a pending row.
CREATE FUNCTION paystack_connections_flow() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_free text[];
  v_sealed_moved boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a Paystack connection is never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_flow',
        DETAIL = 'delete';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status::text <> 'pending' OR NEW.secret_key_ciphertext IS NULL
      OR NEW.secret_key_hash IS NULL OR NEW.approval_request_id IS NOT NULL
      OR NEW.requested_at IS NOT NULL OR NEW.requested_by_user_id IS NOT NULL
      OR NEW.approved_at IS NOT NULL OR NEW.gateway_account_id IS NOT NULL
      OR NEW.ended_at IS NOT NULL OR NEW.ended_by_user_id IS NOT NULL
      OR NEW.flag IS NOT NULL OR NEW.version <> 1
      -- A lineage is its first connection's id, or one the same company already has: a
      -- connection can never answer another company's webhook address.
      OR (NEW.account_ref <> NEW.id AND NOT EXISTS (SELECT 1 FROM paystack_connections p
        WHERE p.organization_id = NEW.organization_id AND p.entity_id = NEW.entity_id
          AND p.account_ref = NEW.account_ref))
    THEN
      RAISE EXCEPTION 'a Paystack connection starts pending, with its sealed key and no decision'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_flow',
          DETAIL = 'insert';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.mode IS DISTINCT FROM OLD.mode
    OR NEW.secret_key_last4 IS DISTINCT FROM OLD.secret_key_last4
    OR NEW.prepared_by_user_id IS DISTINCT FROM OLD.prepared_by_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.account_ref IS DISTINCT FROM OLD.account_ref
  THEN
    RAISE EXCEPTION 'a Paystack connection keeps its company, mode, key and lineage'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_flow',
        DETAIL = 'fixed';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
      (OLD.status::text = 'pending' AND NEW.status::text IN ('live', 'cancelled'))
      OR (OLD.status::text = 'live' AND NEW.status::text IN ('replaced', 'disconnected')))
  THEN
    RAISE EXCEPTION 'a Paystack connection can''t move from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_flow',
        DETAIL = 'status';
  END IF;

  -- The sealed key: rotation re-seals under a new data key, all three together; the wipe clears
  -- all three as a pending row is cancelled. Nothing else touches them.
  v_sealed_moved := NEW.secret_key_ciphertext IS DISTINCT FROM OLD.secret_key_ciphertext
    OR NEW.secret_key_key_id IS DISTINCT FROM OLD.secret_key_key_id
    OR NEW.secret_key_hash IS DISTINCT FROM OLD.secret_key_hash;
  IF v_sealed_moved AND NOT (
      (OLD.secret_key_ciphertext IS NOT NULL AND NEW.secret_key_ciphertext IS NOT NULL
        AND NEW.secret_key_hash IS NOT NULL
        AND NEW.secret_key_key_id IS DISTINCT FROM OLD.secret_key_key_id
        AND NEW.secret_key_ciphertext IS DISTINCT FROM OLD.secret_key_ciphertext
        AND NEW.status IS NOT DISTINCT FROM OLD.status)
      OR (OLD.status::text = 'pending' AND NEW.status::text = 'cancelled'
        AND NEW.secret_key_ciphertext IS NULL AND NEW.secret_key_key_id IS NULL
        AND NEW.secret_key_hash IS NULL))
  THEN
    RAISE EXCEPTION 'a Paystack key changes only by rotation, or is wiped as it is cancelled'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_flow',
        DETAIL = 'sealed_key';
  END IF;

  -- What may differ, by where the row was; everything else stays as it was.
  v_free := ARRAY['updated_at', 'secret_key_ciphertext', 'secret_key_key_id', 'secret_key_hash'];
  IF OLD.status::text = 'pending' THEN
    v_free := v_free || ARRAY['status', 'approval_request_id', 'requested_by_user_id',
      'requested_at', 'gateway_account_id', 'approved_at', 'ended_at',
      'ended_by_user_id', 'version'];
    IF (OLD.approval_request_id IS NOT NULL
          AND NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id)
      OR (OLD.requested_at IS NOT NULL AND NEW.requested_at IS DISTINCT FROM OLD.requested_at)
      OR (OLD.requested_by_user_id IS NOT NULL
          AND NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id)
      OR (NEW.status::text <> 'live'
          AND (NEW.gateway_account_id IS NOT NULL OR NEW.approved_at IS NOT NULL))
      OR (NEW.status::text <> 'cancelled'
          AND (NEW.ended_at IS NOT NULL OR NEW.ended_by_user_id IS NOT NULL))
    THEN
      RAISE EXCEPTION 'a pending Paystack connection is asked for once, and decided once'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_flow',
          DETAIL = 'pending';
    END IF;
  ELSIF OLD.status::text = 'live' THEN
    v_free := v_free || ARRAY['settlement_account_id', 'flag', 'flag_message', 'flagged_at',
      'dva_status', 'dva_bank_slug', 'dva_bank_name', 'dva_unavailable_message', 'version'];
    IF NEW.status::text <> 'live' THEN
      v_free := v_free || ARRAY['status', 'ended_at', 'ended_by_user_id'];
    END IF;
  END IF;
  IF (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free) THEN
    RAISE EXCEPTION 'this Paystack connection can''t change that while %', OLD.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_flow',
        DETAIL = 'frozen';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_connections_flow
  BEFORE INSERT OR UPDATE OR DELETE ON paystack_connections
  FOR EACH ROW EXECUTE FUNCTION paystack_connections_flow();
--> statement-breakpoint

-- The same refusal for TRUNCATE, which skips row triggers.
CREATE FUNCTION paystack_no_truncate() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION '% is kept: it is never truncated', TG_TABLE_NAME
    USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_no_truncate';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_connections_no_truncate
  BEFORE TRUNCATE ON paystack_connections
  FOR EACH STATEMENT EXECUTE FUNCTION paystack_no_truncate();
--> statement-breakpoint

-- 2. paystack_connections_gateway (going live): the gateway is the company's own, a gateway (the
--    composite key already says so), not archived; on the same lineage it is the gateway every
--    earlier connection of that lineage had, and no other lineage's (one gateway per Paystack
--    account, 0087); and the settlement account is still a live NGN bank account of the company. Also on a settlement
--    change while live.
CREATE FUNCTION paystack_connections_gateway() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.status::text <> 'live' THEN
    RETURN NEW;
  END IF;
  IF OLD.status::text = 'pending' THEN
    IF NOT EXISTS (SELECT 1 FROM collection_accounts g
        WHERE g.organization_id = NEW.organization_id AND g.entity_id = NEW.entity_id
          AND g.id = NEW.gateway_account_id AND g.kind::text = 'gateway'
          AND g.archived_at IS NULL)
    THEN
      RAISE EXCEPTION 'a live Paystack connection needs its company''s own gateway account'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_gateway',
          DETAIL = 'gateway';
    END IF;
    IF EXISTS (SELECT 1 FROM paystack_connections p
        WHERE p.organization_id = NEW.organization_id AND p.account_ref = NEW.account_ref
          AND p.id <> NEW.id AND p.gateway_account_id IS NOT NULL
          AND p.gateway_account_id <> NEW.gateway_account_id)
    THEN
      RAISE EXCEPTION 'the same Paystack account keeps its gateway account'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_gateway',
          DETAIL = 'lineage';
    END IF;
    IF EXISTS (SELECT 1 FROM paystack_connections p
        WHERE p.organization_id = NEW.organization_id
          AND p.gateway_account_id = NEW.gateway_account_id
          AND p.account_ref <> NEW.account_ref)
    THEN
      RAISE EXCEPTION 'a gateway account belongs to one Paystack account'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_gateway',
          DETAIL = 'gateway_taken';
    END IF;
  END IF;
  IF (OLD.status::text = 'pending' OR NEW.settlement_account_id IS DISTINCT FROM OLD.settlement_account_id)
    AND NOT EXISTS (SELECT 1 FROM collection_accounts s
      WHERE s.organization_id = NEW.organization_id AND s.entity_id = NEW.entity_id
        AND s.id = NEW.settlement_account_id AND s.kind::text = 'bank'
        AND s.currency = 'NGN' AND s.archived_at IS NULL)
  THEN
    RAISE EXCEPTION 'Paystack settles to a live naira bank account of the company'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_gateway',
        DETAIL = 'account_unavailable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_connections_gateway
  BEFORE UPDATE ON paystack_connections
  FOR EACH ROW EXECUTE FUNCTION paystack_connections_gateway();
--> statement-breakpoint

-- A pending row's settlement account is a bank account too (insert), so a gateway never settles.
CREATE FUNCTION paystack_connections_settles_to_bank() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT collection_account_is_bank(NEW.organization_id, NEW.settlement_account_id) THEN
    RAISE EXCEPTION 'Paystack settles to a bank account, never a gateway'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'paystack_connections_settles_to_bank',
        DETAIL = 'account_unavailable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paystack_connections_settles_to_bank
  BEFORE INSERT ON paystack_connections
  FOR EACH ROW EXECUTE FUNCTION paystack_connections_settles_to_bank();
--> statement-breakpoint

-- 3. provider_events_kept: an event as Paystack sent it never changes and is never removed.
--    Only slice 12's processing fields (status, attempts, next try, processed, error) move, and
--    the NDPA scrub, once: the payload becomes provider_event_scrubbed(payload) as
--    personal_data_scrubbed_at is set. The scrub removes only the buyer's personal fields
--    (names, email, phone, the sender's name and account number, free-text narration and the
--    customer's own metadata); the amounts, references, dates, fees, channel and the receiving
--    account that slice 12 matches on stay.
CREATE FUNCTION provider_event_scrubbed(p jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p
    #- '{data,customer,first_name}' #- '{data,customer,last_name}'
    #- '{data,customer,email}' #- '{data,customer,phone}'
    #- '{data,customer,international_format_phone}' #- '{data,customer,metadata}'
    #- '{data,authorization,account_name}' #- '{data,authorization,sender_name}'
    #- '{data,authorization,sender_bank_account_number}' #- '{data,authorization,narration}'
    #- '{data,dedicated_account,account_name}'
    #- '{data,first_name}' #- '{data,last_name}' #- '{data,email}' #- '{data,phone}'
$$;
--> statement-breakpoint
CREATE FUNCTION provider_events_kept() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a provider event is kept: it is never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'provider_events_kept';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.connection_id IS DISTINCT FROM OLD.connection_id
    OR NEW.provider IS DISTINCT FROM OLD.provider
    OR NEW.event IS DISTINCT FROM OLD.event
    OR NEW.reference IS DISTINCT FROM OLD.reference
    OR NEW.account_ref IS DISTINCT FROM OLD.account_ref
    OR NEW.mode IS DISTINCT FROM OLD.mode
    OR NEW.received_at IS DISTINCT FROM OLD.received_at
    OR (NEW.personal_data_scrubbed_at IS DISTINCT FROM OLD.personal_data_scrubbed_at
      AND NOT (OLD.personal_data_scrubbed_at IS NULL AND NEW.personal_data_scrubbed_at IS NOT NULL
        AND NEW.payload = provider_event_scrubbed(OLD.payload)))
    OR (NEW.payload IS DISTINCT FROM OLD.payload
      AND NOT (OLD.personal_data_scrubbed_at IS NULL AND NEW.personal_data_scrubbed_at IS NOT NULL
        AND NEW.payload = provider_event_scrubbed(OLD.payload)))
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'a provider event stays as it was received'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'provider_events_kept';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER provider_events_kept
  BEFORE UPDATE OR DELETE ON provider_events
  FOR EACH ROW EXECUTE FUNCTION provider_events_kept();
--> statement-breakpoint
CREATE TRIGGER provider_events_no_truncate
  BEFORE TRUNCATE ON provider_events
  FOR EACH STATEMENT EXECUTE FUNCTION paystack_no_truncate();
--> statement-breakpoint

-- 4. journal_lines_valid (0101), with 1180 Paystack clearing added to the bank parents: money in
--    Paystack sits on the gateway's own ledger account (1180-01 …), so 1180 refuses direct lines
--    whether or not it has a gateway child yet. Lines already posted are untouched (the guard
--    runs on insert); a reversal stays exempt. The rest is 0101's function as it was.
CREATE OR REPLACE FUNCTION journal_lines_valid() RETURNS trigger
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
  -- A bank parent (the account the bank_ngn, bank_foreign or paystack_clearing role names, 1100,
  -- 1150 and 1180, or any with bank accounts under it) takes no new lines: money in a bank
  -- sits on that bank account's own ledger account. A reversal is exempt: it mirrors lines
  -- posted before the parent had children, line for line (journal_entries_reversal).
  IF (EXISTS (SELECT 1 FROM ledger_accounts b
        WHERE b.organization_id = NEW.organization_id AND b.parent_id = NEW.account_id
          AND b.collection_account_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM ledger_posting_roles r
        WHERE r.organization_id = NEW.organization_id AND r.account_id = NEW.account_id
          AND r.role::text IN ('bank_ngn', 'bank_foreign', 'paystack_clearing')))
    AND NOT EXISTS (SELECT 1 FROM journal_entries e
      WHERE e.organization_id = NEW.organization_id AND e.id = NEW.entry_id
        AND e.reverses_entry_id IS NOT NULL)
  THEN
    RAISE EXCEPTION 'a bank parent takes no lines: post to its bank account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'journal_lines_valid', DETAIL = 'bank_parent';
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

-- 5. Idempotent: the default rule *Connect or change Paystack* (decision 0061, spec Q12), for
--    every organization with an active owner and no rule for the action yet: any amount, one
--    step, Owner, all companies, as 0117's. New organizations get it at sign-up
--    (seedDefaultRules reads the catalog). Pre-deploy: `select count(*) from organizations`.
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'finance.paystack.connect'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'finance.paystack.connect', NULL, true, owner_member_id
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
    'Connect or change Paystack',
    jsonb_build_object(
      'action', 'Connect or change Paystack',
      'when', 'Any amount',
      'approvedBy', 'Owner',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'finance.paystack.connect',
      'version', 1,
      'migration', '0121_paystack_connections_guards')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key = 'owner' AND r.is_system;
