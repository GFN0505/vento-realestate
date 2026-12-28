import { defaultPermissions, defaultRole, type FeatureKey } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  accountingItems,
  accountingLanding,
  canAddFxRates,
  canChangeChart,
  canChangeFxRates,
  canDraftJournals,
  canEditBooks,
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
  it('opens for Finance with the flag, and lists Journals, Trial balance, FX rates, Account ledger, the chart and Books settings', () => {
    expect(canOpenAccounting(access('finance'))).toBe(true)
    expect(accountingItems(access('finance')).map((i) => i.label)).toEqual([
      'Journals',
      'Trial balance',
      'FX rates',
      'Account ledger',
      'Chart of accounts',
      'Books settings',
    ])
  })

  it('adds Month locking after Trial balance with finance.close, before FX rates', () => {
    const withClose = {
      ...access('finance'),
      features: features('finance', 'finance.ledger', 'finance.close'),
    }
    expect(accountingItems(withClose).map((i) => i.key)).toEqual([
      'journals',
      'trial-balance',
      'month-locking',
      'fx-rates',
      'ledger',
      'chart',
      'books',
    ])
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

  it('changes the books with Accounting edit; a Viewer only reads', () => {
    expect(canEditBooks(access('finance', { allEntities: false }))).toBe(true)
    expect(canEditBooks(access('viewer'))).toBe(false)
  })

  it('lets Accounting create draft journals, never a viewer or a member limited to projects', () => {
    expect(canDraftJournals(access('finance'))).toBe(true)
    expect(canDraftJournals(access('viewer'))).toBe(false)
    expect(canDraftJournals(access('finance', { projectLimited: true }))).toBe(false)
    expect(canDraftJournals(access('finance', { ledger: false }))).toBe(false)
  })

  it('lands on the first section on a computer, the section list on a phone, 404 with none', () => {
    const items = accountingItems(access('finance'))
    expect(accountingLanding(items, true)).toBe('list')
    expect(accountingLanding(items, false)).toBe('/finance/accounting/journals/{-$entryId}')
    expect(accountingLanding(items.slice(4, 5), true)).toBe('/finance/accounting/chart')
    expect(accountingLanding([], false)).toBeNull()
  })

  it('adds FX rates with Accounting create in any company; changes them only with every company', () => {
    expect(canAddFxRates(access('finance', { allEntities: false }))).toBe(true)
    expect(canAddFxRates(access('viewer'))).toBe(false)
    expect(canChangeFxRates(access('finance'))).toBe(true)
    expect(canChangeFxRates(access('finance', { allEntities: false }))).toBe(false)
    expect(canChangeFxRates(access('finance', { projectLimited: true }))).toBe(false)
    expect(canChangeFxRates(access('finance', { ledger: false }))).toBe(false)
  })
})
