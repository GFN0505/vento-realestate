import { defaultPermissions, defaultRole, type FeatureKey } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  accountingItems,
  accountingLanding,
  canChangeChart,
  canOpenAccounting,
  canSwitchAccounts,
} from './accounting-nav'

const features = (...keys: FeatureKey[]) =>
  new Map(keys.map((key) => [key, { earlyAccess: true }] as const))

const access = (
  role: 'finance' | 'viewer' | 'owner',
  more: { ledger?: boolean; projectLimited?: boolean; allEntities?: boolean } = {},
) => ({
  permissions: defaultPermissions(defaultRole(role)),
  features: features('finance', ...(more.ledger === false ? [] : ['finance.ledger' as const])),
  projectLimited: more.projectLimited ?? false,
  allEntities: more.allEntities ?? true,
})

describe('Accounting access', () => {
  it('opens for Finance with the flag, and lists the chart', () => {
    expect(canOpenAccounting(access('finance'))).toBe(true)
    expect(accountingItems(access('finance')).map((i) => i.label)).toEqual(['Chart of accounts'])
  })

  it('stays shut without finance.ledger, for a Viewer, and for someone limited to projects', () => {
    expect(accountingItems(access('finance', { ledger: false }))).toEqual([])
    expect(canOpenAccounting(access('viewer'))).toBe(false)
    expect(canOpenAccounting(access('finance', { projectLimited: true }))).toBe(false)
  })

  it('changes the chart only with every company; switches with one', () => {
    expect(canChangeChart(access('owner'))).toBe(true)
    expect(canChangeChart(access('finance', { allEntities: false }))).toBe(false)
    expect(canSwitchAccounts(access('finance', { allEntities: false }))).toBe(true)
    expect(canSwitchAccounts(access('viewer'))).toBe(false)
  })

  it('lands on the only section, phone or not, and 404s with none', () => {
    const items = accountingItems(access('finance'))
    expect(accountingLanding(items, true)).toBe('/finance/accounting/chart')
    expect(accountingLanding(items, false)).toBe('/finance/accounting/chart')
    expect(accountingLanding([], false)).toBeNull()
  })
})
