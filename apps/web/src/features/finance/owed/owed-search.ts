import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Buyers who owe's address (Finance slice 1 plan §6): `/finance/buyers-who-owe?show=overdue&q=tunde`
 * with `?sheet=remind&sale=<id>` for Send reminder. *All* (overdue and due this week) is the bare
 * address (owner, 23 Dec 2026, Q2). The company and project are the shell's `?entity` and
 * `?project`. Hand-written, read in the page's own chunk; the API checks them again.
 */

export type OwedSearch = {
  /** The chip; *All* is the bare address. */
  show?: 'overdue' | 'due_soon'
  q?: string
  /** Oldest first is the bare address. */
  sort?: 'amount'
  page?: number
  sheet?: 'remind'
  /** The sale Send reminder is for. */
  sale?: string
}

export function validateOwedSearch(search: Record<string, unknown>): OwedSearch {
  const sale = uuidParam(search.sale)
  // A sheet with no sale behind it never opens.
  const sheet = sale ? oneOf(search.sheet, ['remind'] as const) : undefined
  return {
    show: oneOf(search.show, ['overdue', 'due_soon'] as const),
    q: textParam(search.q, 60),
    sort: oneOf(search.sort, ['amount'] as const),
    page: pageParam(search.page),
    sheet,
    sale: sheet ? sale : undefined,
  }
}
