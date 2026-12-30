import { oneOf, pageParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Settings → Integrations' address (Finance slice 11 plan §7). The company the page shows is the
 * shell's `?entity`; the company a sheet or the panel is for is `?company`, so opening one never
 * moves the company switcher:
 * - `?sheet=connect&company=<id>`: Connect Paystack (also Change keys); with no company, the first
 *   company that can still connect, as ⌘K's Connect Paystack opens it;
 * - `?sheet=settlement&company=<id>`: Change settlement account;
 * - `?sheet=disconnect&company=<id>`: the Disconnect confirm;
 * - `?panel=accounts&company=<id>&status=pending&page=2`: the buyers' accounts panel (Need
 *   attention, the default, stays out of the address).
 * Hand-written and read in the page's own chunk, so this parser stays out of Home's first load.
 */

export type IntegrationsSheet = 'connect' | 'settlement' | 'disconnect'
export type AccountsChip = 'failed' | 'pending' | 'active'

export type IntegrationsSearch = {
  sheet?: IntegrationsSheet
  company?: string
  panel?: 'accounts'
  status?: Exclude<AccountsChip, 'failed'>
  page?: number
}

export function validateIntegrationsSearch(search: Record<string, unknown>): IntegrationsSearch {
  const panel = oneOf(search.panel, ['accounts'] as const)
  return {
    sheet: oneOf(search.sheet, ['connect', 'settlement', 'disconnect'] as const),
    company: uuidParam(search.company),
    panel,
    status: panel ? oneOf(search.status, ['pending', 'active'] as const) : undefined,
    page: panel ? pageParam(search.page) : undefined,
  }
}
