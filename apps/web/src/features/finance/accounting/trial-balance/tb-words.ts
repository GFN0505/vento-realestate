import {
  ACCOUNT_CLASS_LABELS,
  ACCOUNT_CLASSES,
  type AccountClass,
  addDays,
  booksStartOnText,
  DEBITS_EQUAL_CREDITS,
  Decimal,
  dueDateText,
  moneyText,
  monthEndOf,
  monthStartOf,
  notLockedText,
  type TrialBalance,
  type TrialBalanceAccount,
  tbDifferenceText,
  tbOpeningText,
} from '@vento/shared'
import { rangeText } from '../../finance-words'
import { balanceText } from '../ledger/ledger-words'

/*
 * The trial balance's words (Finance slice 4 plan §7). The sentences the server shares are in
 * `packages/shared/src/ledger/words.ts`; balances read "₦X Dr" or "₦X Cr" as the ledger's do.
 */

export const TB_COPY = {
  openMonthLocking: 'Open month locking',
  title: 'Trial balance',
  pickCompany: 'Pick a company to see its trial balance.',
  loadError: "The trial balance couldn't load. Check your connection and try again.",
  asAt: 'As at',
  period: 'Period',
  yearToDate: 'Year to date',
  thisMonth: 'This month',
  showAll: 'Show accounts with no balance',
  export: 'Export CSV',
  exported: 'Trial balance exported',
  empty: 'No account has a balance as at this day.',
  opening: 'Opening',
  debits: 'Debits',
  credits: 'Credits',
  closing: 'Closing',
} as const

/** "Victoria Gardens Dev. Ltd · as at 25 Dec 2026". */
export const tbDescription = (tb: Pick<TrialBalance, 'companyName' | 'asAt'>) =>
  `${tb.companyName} · as at ${dueDateText(tb.asAt)}`

/** "Opening at 1 Dec 2026, the books' first day" or "Opening at 1 Jan 2027". */
export function openingLine(tb: Pick<TrialBalance, 'from' | 'books'>): string {
  const start = tb.books.ledgerStartOn
  return tbOpeningText(dueDateText(tb.from), start !== null && addDays(start, 1) === tb.from)
}

/** "December 2026 isn't locked yet. Figures can still change.", until the month is locked. */
export function notLockedLine(tb: Pick<TrialBalance, 'asAt' | 'books'>): string | null {
  const locked = tb.books.lockedThrough
  if (locked && locked >= tb.asAt) return null
  return notLockedText(rangeText(monthStartOf(tb.asAt), monthEndOf(tb.asAt)))
}

/** The foot's two lines: "Closing debit balances ₦X", "Closing credit balances ₦X". */
export const closingTotalsLines = (totals: TrialBalance['totals']) =>
  [
    `Closing debit balances ${moneyText(totals.closingDr, 'NGN')}`,
    `Closing credit balances ${moneyText(totals.closingCr, 'NGN')}`,
  ] as const

/** A movement: "–" for none. */
export const tbAmount = (v: string) => (isZero(v) ? '–' : moneyText(v, 'NGN'))

/**
 * What has no column of its own, under the account: "Opening ₦150,000.00 Dr", then
 * "Dr ₦X · Cr ₦X" where Debits and Credits have no column either.
 */
export function movementText(
  row: Pick<TrialBalanceAccount, 'opening' | 'debits' | 'credits'>,
  show: { opening: boolean; movement: boolean },
): string {
  const parts: string[] = []
  if (show.opening) parts.push(`Opening ${balanceText(row.opening)}`)
  if (show.movement) parts.push(`Dr ${tbAmount(row.debits)}`, `Cr ${tbAmount(row.credits)}`)
  return parts.join(' · ')
}

/**
 * As at a day before the books in Vento Real Estate begin: nothing to show, so say when they
 * start rather than totals of nothing.
 */
export function beforeBooksLine(tb: Pick<TrialBalance, 'asAt' | 'books'>): string | null {
  const start = tb.books.ledgerStartOn
  if (!start || tb.asAt >= start) return null
  return booksStartOnText(dueDateText(start))
}

/** "Debits equal credits", or the difference (never hidden). */
export function balancedText(tb: Pick<TrialBalance, 'totals' | 'balanced'>): string {
  if (tb.balanced) return DEBITS_EQUAL_CREDITS
  const diff = new Decimal(tb.totals.closingDr).minus(tb.totals.closingCr).abs()
  return `${tbDifferenceText(moneyText(diff, 'NGN'))}.`
}

export const isZero = (v: string) => new Decimal(v).isZero()

export type TbGroup = {
  cls: AccountClass
  label: string
  rows: { row: TrialBalanceAccount; child: boolean }[]
}

/** By class (Assets · Liabilities · Equity · Income · Costs); a child under its parent indented. */
export function tbGroups(rows: readonly TrialBalanceAccount[]): TbGroup[] {
  const ids = new Set(rows.map((r) => r.account.id))
  return ACCOUNT_CLASSES.map((cls) => ({
    cls,
    label: ACCOUNT_CLASS_LABELS[cls],
    rows: rows
      .filter((r) => r.account.class === cls)
      .map((row) => ({
        row,
        child: row.account.parentId !== null && ids.has(row.account.parentId),
      })),
  })).filter((g) => g.rows.length > 0)
}

/** The account ledger for the trial balance's own days. */
export const ledgerSearch = (
  tb: Pick<TrialBalance, 'from' | 'asAt' | 'books'>,
  accountId: string,
) => ({
  entity: tb.books.entityId,
  account: accountId,
  from: tb.from,
  to: tb.asAt,
})
