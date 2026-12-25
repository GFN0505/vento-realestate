import { type Currency, Decimal, type LedgerBalance } from '@vento/shared'

// The account ledger's pure assembly (Finance slice 4 plan §5 "Account ledger", decision 0072):
// where a page starts from each day's line count, and each row's running balance from the
// balance before the page. Lines are in ledger order (entry date, JE number, line position), so a
// row's balance is the same on any page and page size.

/** One day of an account's lines in the period, from the covering index. */
export type DayTotals = {
  day: string
  n: number
  debits: Decimal
  credits: Decimal
  net: Decimal
  currency: Decimal
}

/** Where page row 0 sits: its day, how many of that day's lines come before it, and the last day. */
export type PageStart = {
  /** The page's first day (index into `days`). */
  first: number
  /** Lines of the first day before the page. */
  skip: number
  /** The page's last day (index into `days`). */
  last: number
}

/**
 * The days a page of `size` lines from `offset` covers, or null past the end. Reading only those
 * days keeps every page the same cost, the last ones included.
 */
export function locatePage(days: readonly DayTotals[], offset: number, size: number): PageStart {
  let seen = 0
  let first = -1
  let skip = 0
  for (let i = 0; i < days.length; i++) {
    const n = days[i]?.n ?? 0
    if (first < 0 && seen + n > offset) {
      first = i
      skip = offset - seen
    }
    seen += n
    if (first >= 0 && seen >= offset + size) return { first, skip, last: i }
  }
  return first < 0 ? { first: -1, skip: 0, last: -1 } : { first, skip, last: days.length - 1 }
}

/** Σ net and currency of the period's days before `index`. */
export function sumBefore(days: readonly DayTotals[], index: number) {
  let net = new Decimal(0)
  let currency = new Decimal(0)
  for (const d of days.slice(0, Math.max(0, index))) {
    net = net.plus(d.net)
    currency = currency.plus(d.currency)
  }
  return { net, currency }
}

/** 2-dp text with no "-0.00". */
export const signedText = (d: Decimal): string => (d.isZero() ? '0.00' : d.toFixed(2))

/** A balance in naira and, for an account with its own currency, in that currency. */
export function toBalance(ngn: Decimal, currency: Decimal, code: Currency | null): LedgerBalance {
  return { ngn: signedText(ngn), currency: code ? { code, amount: signedText(currency) } : null }
}

export type Movement = {
  debit: string
  credit: string
  currencyAmount: string
  /** Added to this row's balance only (the financial year roll); the run carries on without it. */
  shift?: { net: Decimal; currency: Decimal }
}

/**
 * Each row's balance after it: `before` plus every earlier row's debit − credit (and currency
 * amount), worked in Decimal and rounded nowhere (2-dp in, 2-dp out).
 */
export function runningBalances(
  before: { net: Decimal; currency: Decimal },
  rows: readonly Movement[],
  code: Currency | null,
): LedgerBalance[] {
  let net = before.net
  let currency = before.currency
  return rows.map((r) => {
    net = net.plus(r.debit).minus(r.credit)
    currency = currency.plus(r.currencyAmount)
    if (!r.shift) return toBalance(net, currency, code)
    return toBalance(net.plus(r.shift.net), currency.plus(r.shift.currency), code)
  })
}
