import { uuidParam } from '@vento/ui/lib/search-params'

/*
 * Finance → Bank accounts' address: `?archived=1` for archived accounts, `?account=new` for Add
 * account, `?account=<id>` for one account's sheet and `?statements=<id>` for its bank statements. The company is the shell's `?entity`.
 * Hand-written and read in the page's own chunk: the route takes the address as typed.
 */

export type AccountsSearch = {
  archived?: 1
  account?: string
  /** A bank account whose Statements sheet is open (Finance slice 14). */
  statements?: string
}

export function validateAccountsSearch(search: Record<string, unknown>): AccountsSearch {
  return {
    archived: search.archived === 1 || search.archived === '1' ? 1 : undefined,
    account: search.account === 'new' ? 'new' : uuidParam(search.account),
    statements: uuidParam(search.statements),
  }
}
