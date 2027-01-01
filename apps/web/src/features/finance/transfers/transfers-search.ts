import type { TransferNoticeStatus } from '@vento/shared'
import { pageParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Transfers to check's address (three ways to get paid B4): `/finance/transfers-to-check`
 * (waiting, the default, stays out of the address), `?status=received|not_seen`, `&page=2`,
 * `&item=<id>` for one notice's sheet (the Finance email links straight to it), and over it
 * `&sheet=record-receipt` (Record receipt from the notice) or `&sheet=not-in-bank`. The company
 * is the shell's `?entity`. Hand-written and read in the page's own chunk; the API checks again.
 */

/** The views besides the default (waiting), which stays out of the address. */
export type TransfersView = Exclude<TransferNoticeStatus, 'waiting'>
export type TransfersSheet = 'record-receipt' | 'not-in-bank'

export type TransfersSearch = {
  status?: TransfersView
  page?: number
  item?: string
  sheet?: TransfersSheet
}

export function validateTransfersSearch(search: Record<string, unknown>): TransfersSearch {
  const item = uuidParam(search.item)
  const sheet =
    search.sheet === 'record-receipt' || search.sheet === 'not-in-bank' ? search.sheet : undefined
  return {
    status:
      search.status === 'received' || search.status === 'not_seen' ? search.status : undefined,
    page: pageParam(search.page),
    item,
    sheet: item ? sheet : undefined,
  }
}
