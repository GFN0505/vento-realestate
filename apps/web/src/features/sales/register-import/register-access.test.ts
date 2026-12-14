import { type FeatureKey, PERMISSION_MODULES, type PermissionSet } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  canImportSales,
  PAID_LOCKED,
  PAID_NO_FINANCE,
  paidLock,
  seesImportHistory,
} from './register-access'
import { doorOpens } from './register-import-door'

const on = (...keys: string[]) =>
  new Map(keys.map((k) => [k as FeatureKey, { earlyAccess: false }]))
const ALL = on('sales', 'platform.import', 'finance')
/** A permission set with only the given modules' actions. */
const perms = (given: Partial<PermissionSet>): PermissionSet => ({
  ...(Object.fromEntries(PERMISSION_MODULES.map((m) => [m, []])) as unknown as PermissionSet),
  ...given,
})
const full = perms({ sales: ['view', 'create', 'edit'], finance: ['view', 'create'] })

describe('who sees the sales register import', () => {
  it('lets owners and admins with Sales create import', () => {
    expect(canImportSales({ features: ALL, permissions: full, roleKey: 'owner' })).toBe(true)
    expect(canImportSales({ features: ALL, permissions: full, roleKey: 'admin' })).toBe(true)
  })

  it('never offers it to a Sales member or a viewer, whatever their permissions', () => {
    expect(canImportSales({ features: ALL, permissions: full, roleKey: 'sales' })).toBe(false)
    expect(canImportSales({ features: ALL, permissions: full, roleKey: 'viewer' })).toBe(false)
  })

  it('hides it when Excel import or Sales is off', () => {
    expect(canImportSales({ features: on('sales'), permissions: full, roleKey: 'owner' })).toBe(
      false,
    )
    expect(
      canImportSales({ features: on('platform.import'), permissions: full, roleKey: 'owner' }),
    ).toBe(false)
  })

  it('shows the history to anyone with Sales view', () => {
    const viewer = perms({ sales: ['view'] })
    expect(seesImportHistory({ features: ALL, permissions: viewer, roleKey: 'viewer' })).toBe(true)
    expect(seesImportHistory({ features: ALL, permissions: perms({}), roleKey: 'viewer' })).toBe(
      false,
    )
  })

  it('locks paid to date without Finance create, or with Finance off', () => {
    const access = { features: ALL, permissions: full, roleKey: 'admin' as const }
    expect(paidLock(access)).toBeUndefined()
    expect(
      paidLock({ ...access, permissions: perms({ sales: ['create'], finance: ['view'] }) }),
    ).toBe(PAID_LOCKED)
    expect(paidLock({ ...access, features: on('sales', 'platform.import') })).toBe(PAID_NO_FINANCE)
  })

  it('opens the route’s door to exactly the same people', () => {
    for (const roleKey of ['owner', 'admin', 'sales', 'viewer'] as const)
      for (const features of [ALL, on('sales'), on('platform.import')])
        for (const permissions of [full, perms({ sales: ['view'] })]) {
          const a = { features, permissions, roleKey }
          expect(doorOpens(a)).toBe(canImportSales(a))
        }
  })
})
