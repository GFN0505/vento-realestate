import { STATEMENT_TABS, type StatementTab } from '@vento/shared'
import { oneOf, pageParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * The bank statement screens' addresses (Finance slice 14 plan §7). Hand-written and read in
 * the pages' own chunks: the routes take the address as typed. The API checks every id again.
 *
 * Import:   /finance/bank-accounts/import?account=<id>&step=map|preview&job=<id>
 * Matching: /finance/bank-accounts/statements/<id>?tab=check&page=2&line=<id>&sale=<id>
 *           &sheet=not-buyer-money&journal=new|<draftId>
 */

export const IMPORT_STATEMENT_STEPS = ['upload', 'map', 'preview'] as const
export type ImportStatementStep = (typeof IMPORT_STATEMENT_STEPS)[number]

export type ImportStatementSearch = {
  account?: string
  /** Upload is the bare address. */
  step?: Exclude<ImportStatementStep, 'upload'>
  job?: string
}

export function validateImportStatementSearch(s: Record<string, unknown>): ImportStatementSearch {
  const step = oneOf(s.step, IMPORT_STATEMENT_STEPS)
  return {
    account: uuidParam(s.account),
    step: step === 'upload' ? undefined : step,
    job: uuidParam(s.job),
  }
}

export type StatementSearch = {
  /** Exact, the default, stays out of the address. */
  tab?: Exclude<StatementTab, 'exact'>
  page?: number
  /** The line whose sheet is open. */
  line?: string
  /** The sale picked in the line's match panel. */
  sale?: string
  /** The line's Not buyer money sheet, over its line sheet. */
  sheet?: 'not-buyer-money'
  /** A clearing journal for the line: new, or its draft once saved. */
  journal?: string
}

const TABS = STATEMENT_TABS.filter((t): t is Exclude<StatementTab, 'exact'> => t !== 'exact')

export function validateStatementSearch(s: Record<string, unknown>): StatementSearch {
  const line = uuidParam(s.line)
  return {
    tab: oneOf(s.tab, TABS),
    page: pageParam(s.page),
    line,
    sale: line ? uuidParam(s.sale) : undefined,
    sheet: line && s.sheet === 'not-buyer-money' ? 'not-buyer-money' : undefined,
    journal: line ? (s.journal === 'new' ? 'new' : uuidParam(s.journal)) : undefined,
  }
}

type Place = { pathname: string; search: unknown }
const param = (place: Place, key: string) => (place.search as Record<string, unknown>)[key]

/** Mid-import, another page or another account leaves it (and asks first). */
export function leavesStatementImport(current: Place, next: Place): boolean {
  return current.pathname !== next.pathname || param(current, 'account') !== param(next, 'account')
}
