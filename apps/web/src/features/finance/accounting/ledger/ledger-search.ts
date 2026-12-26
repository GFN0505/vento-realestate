import { ACCOUNT_LEDGER_MAX_PAGE, EARLIEST_DATE, lagosTodayIso, monthStartOf } from '@vento/shared'
import { dateParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * The account ledger's address (Finance slice 4 plan §7):
 * `/finance/accounting/ledger?entity=&account=&from=&to=&page=`. `?bank=<collection account>`
 * (Bank accounts' View ledger) names a bank account instead; the page swaps it for its own
 * ledger account. No period means this month so far. Hand-written, read in the page's own chunk.
 */

export type LedgerSearch = {
  account?: string
  /** A bank account (collection account) whose own ledger account to show. */
  bank?: string
  from?: string
  to?: string
  page?: number
}

/** A real date the books can hold (the API refuses one before 1900). */
const bookDate = (value: unknown) => {
  const date = dateParam(value)
  return date && date >= EARLIEST_DATE ? date : undefined
}

/**
 * A page past 1. The ledger reaches past the lists' 9,999 pages (a page costs the same at any
 * depth, ACCOUNT_LEDGER_MAX_PAGE), so Latest on a long account isn't dropped from the address.
 */
export function ledgerPageParam(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isInteger(n) && n > 1 && n <= ACCOUNT_LEDGER_MAX_PAGE ? n : undefined
}

export function validateLedgerSearch(search: Record<string, unknown>): LedgerSearch {
  const from = bookDate(search.from)
  const to = bookDate(search.to)
  // Both or neither, the right way round: anything else is the default period.
  const period = from && to && from <= to ? { from, to } : {}
  return {
    account: uuidParam(search.account),
    bank: uuidParam(search.bank),
    ...period,
    page: ledgerPageParam(search.page),
  }
}

/** The period asked for, or this month so far. */
export function ledgerPeriod(search: LedgerSearch, today = lagosTodayIso()) {
  return search.from && search.to
    ? { from: search.from, to: search.to }
    : { from: monthStartOf(today), to: today }
}
