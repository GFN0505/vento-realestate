import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ROLES,
  defaultPermissions,
  defaultRole,
  defaultRoleAllows,
  SYSTEM_ROLE_KEYS,
} from './default-roles'
import { approvableModules, modulesWithUnofferedActions, PERMISSION_MODULES } from './permissions'
import { roleNeedsTwoStep } from './role-rules'

describe('default roles', () => {
  it('ships the nine built-in roles in the spec order', () => {
    expect(DEFAULT_ROLES.map((r) => r.key)).toEqual([...SYSTEM_ROLE_KEYS])
  })

  it('requires two-step for every role but Sales and Viewer (approvers too, decision 0024)', () => {
    const required = DEFAULT_ROLES.filter((r) => r.requiresTwoStep).map((r) => r.key)
    expect(required).toEqual([
      'owner',
      'admin',
      'land_legal',
      'project_manager',
      'finance',
      'hr',
      'facility',
    ])
  })

  it('requires two-step exactly where the custom-role rule would lock it on', () => {
    for (const role of DEFAULT_ROLES) {
      expect(roleNeedsTwoStep(defaultPermissions(role)), role.key).toBe(role.requiresTwoStep)
    }
  })

  it('gives every role a level for every module', () => {
    for (const role of DEFAULT_ROLES) {
      expect(Object.keys(role.levels).sort()).toEqual([...PERMISSION_MODULES].sort())
    }
  })

  it('keeps Settings to owners and admins', () => {
    const settings = SYSTEM_ROLE_KEYS.filter((k) => defaultRoleAllows(k, 'settings', 'view'))
    expect(settings).toEqual(['owner', 'admin'])
  })

  it('lets finance approve in Land & title (encumbrances), Projects (POs), Sales, Finance, Accounting and HR', () => {
    expect(approvableModules(defaultPermissions(defaultRole('finance')))).toEqual([
      'land',
      'projects',
      'sales',
      'finance',
      'accounting',
      'hr',
    ])
  })

  it('gives finance View and Approve in Projects, never drafting (plan §6)', () => {
    expect(defaultPermissions(defaultRole('finance')).projects).toEqual(['view', 'approve'])
  })

  it('gives sales Edit (no delete or approve) in Sales & CRM', () => {
    expect(defaultPermissions(defaultRole('sales')).sales).toEqual([
      'view',
      'create',
      'edit',
      'export',
    ])
  })

  it('keeps viewers out of HR & payroll and lets them change nothing', () => {
    const viewer = defaultPermissions(defaultRole('viewer'))
    expect(viewer.hr).toEqual([])
    expect(
      Object.values(viewer)
        .flat()
        .every((a) => a === 'view'),
    ).toBe(true)
  })

  // Decision 0060: the ledger is its own module. Owners, admins and finance get all of it;
  // every other built-in role, Viewer included, gets none.
  it('gives Accounting only to owners, admins and finance, in full', () => {
    const full = SYSTEM_ROLE_KEYS.filter((k) => defaultRoleAllows(k, 'accounting', 'view'))
    expect(full).toEqual(['owner', 'admin', 'finance'])
    for (const key of full) {
      expect(defaultPermissions(defaultRole(key)).accounting).toEqual([
        'view',
        'create',
        'edit',
        'delete',
        'export',
        'approve',
      ])
    }
  })

  // Decision 0070: AI only has View (Ask). Owner, Admin, Project manager and Finance get it; Sales
  // doesn't (the role covers agents), nor does anyone else.
  it('gives AI View only to owners, admins, project managers and finance', () => {
    const asking = SYSTEM_ROLE_KEYS.filter((k) => defaultRoleAllows(k, 'ai', 'view'))
    expect(asking).toEqual(['owner', 'admin', 'project_manager', 'finance'])
    for (const role of DEFAULT_ROLES) {
      expect(defaultPermissions(role).ai, role.key).toEqual(
        asking.includes(role.key) ? ['view'] : [],
      )
    }
  })

  it('offers every built-in role only the actions each module has', () => {
    for (const role of DEFAULT_ROLES) {
      expect(modulesWithUnofferedActions(defaultPermissions(role)), role.key).toEqual([])
    }
  })

  it('gives HR full HR & payroll and view of documents only', () => {
    const hr = defaultPermissions(defaultRole('hr'))
    const modules = PERMISSION_MODULES.filter((m) => hr[m].length > 0)
    expect(modules).toEqual(['hr', 'documents'])
  })
})
