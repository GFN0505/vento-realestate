import { uuidParam } from '@vento/ui/lib/search-params'

/*
 * Finance → Bank accounts' address: `?archived=1` for archived accounts, `?account=new` for Add
 * account and `?account=<id>` for one account's sheet. The company is the shell's `?entity`.
 * Hand-written and read in the page's own chunk: the route takes the address as typed.
 */

export type AccountsSearch = {
  archived?: 1
  account?: string
}

export function validateAccountsSearch(search: Record<string, unknown>): AccountsSearch {
  return {
    archived: search.archived === 1 || search.archived === '1' ? 1 : undefined,
    account: search.account === 'new' ? 'new' : uuidParam(search.account),
  }
}
