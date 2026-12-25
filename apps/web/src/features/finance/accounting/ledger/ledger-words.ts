import {
  type AccountLedger,
  type AccountLine,
  type Currency,
  Decimal,
  dueDateText,
  type LedgerBalance,
  moneyText,
  yearStartOf,
} from '@vento/shared'
import { rangeText } from '../../finance-words'

/*
 * The account ledger's words (Finance slice 4 plan §7). The sentences the server shares are in
 * `packages/shared/src/ledger/words.ts`. A balance reads "₦612,480,150.00 Dr" (debit) or "… Cr".
 */

export const LEDGER_COPY = {
  title: 'Account ledger',
  pickCompany: 'Pick a company to see its account ledgers.',
  accountLabel: 'Account',
  accountPlaceholder: 'Pick an account',
  accountSearch: 'Search by code or name',
  accountEmpty: 'No account has that code or name.',
  accountsLoading: 'Loading accounts…',
  accountsError: "The accounts couldn't load. Check your connection and try again.",
  loadError: "This ledger couldn't load. Check your connection and try again.",
  notFound: "This account isn't in this company's books.",
  bankMissing: "That bank account has no account in this company's books yet. Pick an account.",
  export: 'Export CSV',
  exported: 'Account ledger exported',
  exportLimit: 'One export holds up to 50,000 lines. Pick a shorter period.',
  latest: 'Latest',
  debits: 'Debits',
  credits: 'Credits',
  balance: 'Balance',
} as const

/** "₦612,480,150.00 Dr", "₦4,000.00 Cr", "₦0.00". */
export function balanceText(amount: string, currency: Currency = 'NGN'): string {
  const value = new Decimal(amount)
  const text = moneyText(value.abs(), currency)
  if (value.isZero()) return text
  return `${text} ${value.isNegative() ? 'Cr' : 'Dr'}`
}

/** A balance's own-currency part, for a foreign bank account's own account: "£168,450.00 Dr". */
export const currencyBalanceText = (b: LedgerBalance): string | null =>
  b.currency ? balanceText(b.currency.amount, b.currency.code) : null

export const openingLabel = (from: string) => `Opening at ${dueDateText(from)}`
export const closingLabel = (to: string) => `Closing at ${dueDateText(to)}`

/** "from 1 to 25 Dec 2026", "on 25 Dec 2026", for the empty period. */
export function periodWords(from: string, to: string): string {
  if (from === to) return `on ${dueDateText(from)}`
  const range = rangeText(from, to)
  return /^\d/.test(range) ? `from ${range.replace(/\s*–\s*/, ' to ')}` : `in ${range}`
}

/** "1100-01 Wema Bank ··6789". */
export const accountName = (a: Pick<AccountLedger['account'], 'code' | 'name'>) =>
  `${a.code} ${a.name}`

/** A line's own amount, signed: debit positive. */
export const lineNet = (l: Pick<AccountLine, 'debit' | 'credit'>) =>
  new Decimal(l.debit).minus(l.credit)

/**
 * Where the financial year rolled between two lines (decision 0072): the balance after a line
 * isn't the one before plus its own amount. Income and costs start again at zero; retained
 * earnings takes in the year's result. Returns the new year's first day, or null.
 */
export function yearRollBefore(
  line: AccountLine,
  before: string,
  previousDay: string,
  fyStartMonth: number,
): string | null {
  const start = yearStartOf(line.entryDate, fyStartMonth)
  if (start <= previousDay) return null
  const expected = new Decimal(before).plus(lineNet(line))
  return expected.eq(line.balance.ngn) ? null : start
}

/** "1 Jan 2027 · A new financial year: income and costs start again at zero." */
export function yearRollText(start: string, retained: boolean): string {
  const what = retained
    ? 'last year’s result of income and costs moves into this balance'
    : 'the balance starts again at zero'
  return `${dueDateText(start)} · A new financial year: ${what}.`
}

/**
 * The period crosses a financial year start (decision 0072): said once under the figures, so
 * "opening + debits − credits" not matching the closing is explained.
 */
export function crossesYearText(from: string, to: string, fyStartMonth: number): string | null {
  const start = yearStartOf(to, fyStartMonth)
  if (start <= from) return null
  return `A new financial year starts on ${dueDateText(start)}. Income and costs start again at zero there, and retained earnings takes in the year’s result, so the closing isn’t the opening plus this period’s debits and credits.`
}

/** Only income, costs and retained earnings roll. */
export const rolls = (cls: AccountLedger['account']['class'], retained: boolean) =>
  cls === 'income' || cls === 'expense' || retained

/** "Lines 51–100 of 120". */
export function linesText(page: number, pageSize: number, total: number): string {
  const n = (v: number) => v.toLocaleString('en-NG')
  const from = (page - 1) * pageSize + 1
  const to = Math.min(page * pageSize, total)
  return `${n(from)}–${n(to)} of ${n(total)}`
}

/** Under a line's description: its sale and project, then its memo (plan §7). */
export function accountLineDetails(line: AccountLine): string[] {
  const out: string[] = []
  if (line.sale) {
    if (line.sale.removed || !line.sale.ref) out.push('Sale removed by import undo')
    else out.push(line.sale.buyer ? `${line.sale.ref} · ${line.sale.buyer}` : line.sale.ref)
  }
  if (line.project) out.push(line.project.name)
  if (line.memo) out.push(line.memo)
  return out
}

/** A line's own amount with its side: "₦29,750,000.00 Dr". */
export const lineAmountText = (line: AccountLine) => balanceText(lineNet(line).toFixed(2))

/** "₦29,750,000.00", or nothing on the other side. */
export const sideAmount = (v: string) => (/^0+(\.0+)?$/.test(v) ? '' : moneyText(v, 'NGN'))
