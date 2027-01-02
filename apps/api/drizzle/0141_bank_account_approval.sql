-- Three ways to get paid B7 (decision 0098, owner 1 Jan 2027): the bank details buyers see
-- change only with the Owner's approval.
-- 1. The default rule *Change the bank details buyers see* for every organization with an active
--    owner and no rule for the action yet: any amount, one step, Owner, all companies, as 0121's
--    for Paystack. New organizations get it at sign-up (seedDefaultRules reads the catalog).
--    Without a rule the action is refused (`whenNoRule: 'refuse'`), so this must run before the
--    code that asks for it serves requests.
-- 2. What buyers last saw (security M1): `last_shown_*` on each bank account, kept by the trigger
--    below, so showing an account again is compared with the details buyers last had, not with
--    whatever a hidden account was edited to. Backfilled from the accounts shown now (and archived
--    ones that were shown when archived).
-- 3. The guard (security L3): a bank account can't start showing, or change a field buyers see
--    while shown, unless the transaction set `vento.bank_show_request` to its id (the approval's
--    execute, the only owner's at-once path, the seed). Inserts aren't guarded: the service adds
--    every account hidden and asks to show it.
-- Every statement is safe to run again (the release step re-runs this file, RUNBOOK): a second
-- run adds no rule, no column and no trigger twice. Pre-deploy: `select count(*) from organizations`.
ALTER TABLE "collection_accounts" ADD COLUMN IF NOT EXISTS "last_shown_bank_name" text;--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD COLUMN IF NOT EXISTS "last_shown_account_name" text;--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD COLUMN IF NOT EXISTS "last_shown_account_number" text;--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD COLUMN IF NOT EXISTS "last_shown_currency" char(3);--> statement-breakpoint
ALTER TABLE "collection_accounts" ADD COLUMN IF NOT EXISTS "last_shown_at" timestamp with time zone;--> statement-breakpoint
-- The accounts buyers see now, and the archived ones that were shown when archived. The trigger
-- below doesn't exist yet on a first run, and on a later run the fields already agree.
UPDATE collection_accounts SET
  last_shown_bank_name = bank_name,
  last_shown_account_name = account_name,
  last_shown_account_number = account_number,
  last_shown_currency = currency,
  last_shown_at = coalesce(archived_at, updated_at)
WHERE kind = 'bank' AND show_on_letters AND last_shown_at IS NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION collection_accounts_shown_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  was_shown boolean := TG_OP = 'UPDATE' AND OLD.kind = 'bank' AND OLD.show_on_letters
    AND OLD.archived_at IS NULL;
  is_shown boolean := NEW.kind = 'bank' AND NEW.show_on_letters AND NEW.archived_at IS NULL;
BEGIN
  IF TG_OP = 'UPDATE' AND is_shown
    AND (NOT was_shown
      OR NEW.bank_code IS DISTINCT FROM OLD.bank_code
      OR NEW.bank_name IS DISTINCT FROM OLD.bank_name
      OR NEW.account_name IS DISTINCT FROM OLD.account_name
      OR NEW.account_number IS DISTINCT FROM OLD.account_number
      OR NEW.currency IS DISTINCT FROM OLD.currency)
    AND current_setting('vento.bank_show_request', true) IS DISTINCT FROM NEW.id::text
  THEN
    RAISE EXCEPTION 'the bank details buyers see change only with the Owner''s approval'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'collection_accounts_shown_guard';
  END IF;
  IF is_shown THEN
    NEW.last_shown_bank_name := NEW.bank_name;
    NEW.last_shown_account_name := NEW.account_name;
    NEW.last_shown_account_number := NEW.account_number;
    NEW.last_shown_currency := NEW.currency;
    NEW.last_shown_at := now();
  ELSIF was_shown THEN
    -- It stops showing now: keep what buyers last saw, and when.
    NEW.last_shown_bank_name := OLD.bank_name;
    NEW.last_shown_account_name := OLD.account_name;
    NEW.last_shown_account_number := OLD.account_number;
    NEW.last_shown_currency := OLD.currency;
    NEW.last_shown_at := now();
  ELSIF TG_OP = 'UPDATE' THEN
    -- Hidden before and after: what buyers last saw stays as it was, whatever the update says.
    NEW.last_shown_bank_name := OLD.last_shown_bank_name;
    NEW.last_shown_account_name := OLD.last_shown_account_name;
    NEW.last_shown_account_number := OLD.last_shown_account_number;
    NEW.last_shown_currency := OLD.last_shown_currency;
    NEW.last_shown_at := OLD.last_shown_at;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS collection_accounts_shown_guard ON collection_accounts;--> statement-breakpoint
CREATE TRIGGER collection_accounts_shown_guard BEFORE INSERT OR UPDATE ON collection_accounts
  FOR EACH ROW EXECUTE FUNCTION collection_accounts_shown_guard();--> statement-breakpoint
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
    WHERE ar.organization_id = o.id AND ar.action_key = 'finance.bank_account.show'
  )
),
new_rules AS (
  INSERT INTO approval_rules (id, organization_id, action_key, min_amount, applies_to_all, created_by_member_id)
  SELECT rule_id, organization_id, 'finance.bank_account.show', NULL, true, owner_member_id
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
    'Change the bank details buyers see',
    jsonb_build_object(
      'action', 'Change the bank details buyers see',
      'when', 'Any amount',
      'approvedBy', 'Owner',
      'companies', 'All companies'),
    jsonb_build_object(
      'actionKey', 'finance.bank_account.show',
      'version', 1,
      'migration', '0141_bank_account_approval')
  FROM defaults
)
INSERT INTO approval_rule_step_roles (organization_id, step_id, role_id)
SELECT d.organization_id, d.step_id, r.id
FROM defaults d
JOIN roles r ON r.organization_id = d.organization_id AND r.key = 'owner' AND r.is_system;
