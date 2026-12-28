import type { FeatureKey } from '@vento/shared'
import type { NavAccess } from '@/features/shell/nav'
import { can } from '@/lib/permissions'

/*
 * Accounting's sections (Finance slice 2 plan §7), in the order they appear. One registry feeds
 * Finance's Accounting tab, the section list, `/finance/accounting`'s landing and ⌘K, so a later
 * slice adds Journals, Trial balance, Books settings, Month locking or FX rates in one line. Read
 * by the route tree's guards, so no copy beyond the labels and no other import.
 */

export type AccountingPath =
  | '/finance/accounting/journals/{-$entryId}'
  | '/finance/accounting/trial-balance'
  | '/finance/accounting/month-locking'
  | '/finance/accounting/fx-rates'
  | '/finance/accounting/between-companies'
  | '/finance/accounting/ledger'
  | '/finance/accounting/chart'
  | '/finance/accounting/books'

export type AccountingItem = {
  key:
    | 'journals'
    | 'trial-balance'
    | 'month-locking'
    | 'fx-rates'
    | 'between-companies'
    | 'ledger'
    | 'chart'
    | 'books'
  label: string
  /** The phone list's second line. */
  summary: string
  to: AccountingPath
  feature: FeatureKey
}

export const ACCOUNTING_ITEMS: readonly AccountingItem[] = [
  // Finance slice 4: the books themselves come first.
  {
    key: 'journals',
    label: 'Journals',
    summary: 'Every entry, numbered in the order posted',
    to: '/finance/accounting/journals/{-$entryId}',
    feature: 'finance.ledger',
  },
  {
    key: 'trial-balance',
    label: 'Trial balance',
    summary: 'Every account as at a day; debits equal credits',
    to: '/finance/accounting/trial-balance',
    feature: 'finance.ledger',
  },
  // Finance slice 6 (plan §7): lock a finished month once its checklist is worked out.
  {
    key: 'month-locking',
    label: 'Month locking',
    summary: 'Lock finished months; reopen by approval',
    to: '/finance/accounting/month-locking',
    feature: 'finance.close',
  },
  // Finance slice 7 (plan §7): the organization's rates, for receipts and month-end revaluation.
  {
    key: 'fx-rates',
    label: 'FX rates',
    summary: 'Rates for receipts and month-end revaluation',
    to: '/finance/accounting/fx-rates',
    feature: 'finance.ledger',
  },
  // Finance slice 5 (plan §7): money owed inside the group, pair by pair.
  {
    key: 'between-companies',
    label: 'Between companies',
    summary: 'What each company owes the others; each pair agrees or differs',
    to: '/finance/accounting/between-companies',
    feature: 'finance.intercompany',
  },
  {
    key: 'ledger',
    label: 'Account ledger',
    summary: 'One account’s lines with the balance after each',
    to: '/finance/accounting/ledger',
    feature: 'finance.ledger',
  },
  {
    key: 'chart',
    label: 'Chart of accounts',
    summary: 'The accounts every company posts to',
    to: '/finance/accounting/chart',
    feature: 'finance.ledger',
  },
  {
    key: 'books',
    label: 'Books settings',
    summary: 'Start date, VAT on costs and opening balances',
    to: '/finance/accounting/books',
    feature: 'finance.ledger',
  },
]

type Access = Pick<NavAccess, 'permissions' | 'features' | 'projectLimited'>

/**
 * Accounting is open with `finance.ledger`, Accounting view, and access by company: the books are
 * kept per company, so a member limited to projects has none (decision 0060). The server decides.
 */
export function canOpenAccounting(access: Access): boolean {
  return (
    access.features.has('finance.ledger') &&
    can(access.permissions, 'accounting', 'view') &&
    access.projectLimited !== true
  )
}

/** The sections this member can open, in order; none without Accounting. */
export function accountingItems(access: Access): readonly AccountingItem[] {
  if (!canOpenAccounting(access)) return []
  return ACCOUNTING_ITEMS.filter((item) => access.features.has(item.feature))
}

/**
 * Changing the chart (add, rename, archive, restore) needs Accounting edit and every company: the
 * chart is shared by the whole group (owner, 24 Dec 2026, Q2).
 */
export function canChangeChart(access: Access & Pick<NavAccess, 'allEntities'>): boolean {
  return (
    canOpenAccounting(access) &&
    can(access.permissions, 'accounting', 'edit') &&
    access.allEntities === true
  )
}

/** Switching an account on or off needs Accounting edit in that company (any company in scope). */
export function canSwitchAccounts(access: Access): boolean {
  return canOpenAccounting(access) && can(access.permissions, 'accounting', 'edit')
}

/**
 * Books settings and opening balances (Finance slice 3): changing them needs Accounting edit; the
 * server checks the company.
 */
export function canEditBooks(access: Access): boolean {
  return canOpenAccounting(access) && can(access.permissions, 'accounting', 'edit')
}

/** Drafting manual journals (Finance slice 5): Accounting create; the server checks the company. */
export function canDraftJournals(access: Access): boolean {
  return canOpenAccounting(access) && can(access.permissions, 'accounting', 'create')
}

/** Adding an FX rate (Finance slice 7, owner Q7): Accounting create in any company. */
export function canAddFxRates(access: Access): boolean {
  return canOpenAccounting(access) && can(access.permissions, 'accounting', 'create')
}

/**
 * Correcting, removing or withdrawing one changes what every company is offered: Accounting edit
 * with every company (owner Q7). The server checks again.
 */
export function canChangeFxRates(access: Access & Pick<NavAccess, 'allEntities'>): boolean {
  return (
    canOpenAccounting(access) &&
    can(access.permissions, 'accounting', 'edit') &&
    access.allEntities === true
  )
}

/** Where `/finance/accounting` lands: the only section, or the first on a computer; null = 404. */
export function accountingLanding(
  items: readonly AccountingItem[],
  phone: boolean,
): AccountingPath | 'list' | null {
  const first = items[0]
  if (!first) return null
  return items.length === 1 || !phone ? first.to : 'list'
}
