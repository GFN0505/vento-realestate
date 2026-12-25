import { ACCOUNT_CLASSES, type AccountClass } from '@vento/shared'
import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Chart of accounts' address (Finance slice 2 plan §7):
 * `/finance/accounting/chart?q=61&class=expense&show=archived&page=2`, with
 * `?sheet=add-account` or `?sheet=rename&account=<id>`. Active is the bare address. The company
 * is the shell's `?entity`. Hand-written, read in the page's own chunk; the API checks it again.
 */

export type ChartSearch = {
  /** Code or name. */
  q?: string
  class?: AccountClass
  /** The chip; Active is the bare address. */
  show?: 'archived' | 'all'
  page?: number
  sheet?: 'add-account' | 'rename'
  /** The account Rename is for. */
  account?: string
}

/** A typed `?q=6100` arrives as a number: a code is still a search. */
const searchText = (value: unknown) =>
  textParam(typeof value === 'number' ? String(value) : value, 60)

export function validateChartSearch(search: Record<string, unknown>): ChartSearch {
  const account = uuidParam(search.account)
  const sheet = oneOf(search.sheet, ['add-account', 'rename'] as const)
  // Rename with no account behind it never opens.
  const open = sheet === 'rename' && !account ? undefined : sheet
  return {
    q: searchText(search.q),
    class: oneOf(search.class, ACCOUNT_CLASSES),
    show: oneOf(search.show, ['archived', 'all'] as const),
    page: pageParam(search.page),
    sheet: open,
    account: open === 'rename' ? account : undefined,
  }
}
