-- Idempotent (decision 0070): AI View (Ask) for the Owner, Admin, Project manager and Finance
-- built-in roles in every organization that exists now; new organizations get it at sign-up
-- (syncSystemRoles reads DEFAULT_ROLES). Custom roles, Sales and the other built-in roles get
-- none. AI View needs no two-step. As in 0090: one statement, each role's version bumped, and the
-- change in the organization's audit trail by "System" (the event reads role_permissions as
-- before the insert, so `before` is what the role had). 0094 committed the enum value, so it can
-- be used here. Grouped once (`gained`), not looked up per role.
WITH added AS (
  INSERT INTO role_permissions (organization_id, role_id, module, action)
  SELECT r.organization_id, r.id, 'ai', 'view'
  FROM roles r
  WHERE r.key IN ('owner', 'admin', 'project_manager', 'finance') AND r.is_system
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
    WHERE rp.role_id = b.id AND rp.module = 'ai'
  ), '[]'::jsonb) AS actions
  FROM bumped b JOIN gained g ON g.role_id = b.id
)
INSERT INTO audit_events (organization_id, actor_user_id, actor_name, action, target_type,
  target_id, target_label, before, after, metadata)
SELECT b.organization_id, NULL, 'System', 'role.updated', 'role', b.id, b.name,
  jsonb_build_object('permissions', jsonb_build_object('ai', w.actions)),
  jsonb_build_object('permissions', jsonb_build_object('ai', w.actions || w.gained)),
  jsonb_build_object(
    'version', b.version,
    'changes', jsonb_build_array(jsonb_build_object(
      'module', 'ai', 'added', w.gained, 'removed', '[]'::jsonb)),
    'migration', '0096_ask_guards')
FROM bumped b JOIN was w ON w.id = b.id;
