import { UNMATCHED_REASONS, UNMATCHED_STATUSES, type UnmatchedReason } from '@vento/shared'
import { oneOf, pageParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Unmatched money in's address (Finance slice 12 plan §7; slice 13 §7):
 * `/finance/unmatched?reason=sale_closed&status=resolved&page=2`, with `&item=<id>` for one
 * payment's details and `&sale=<id>` for the sale picked to match it to (so a reload or a shared
 * link keeps the match panel where it was). *Open*, the default, stays out of the address. The
 * company is the shell's `?entity`. Hand-written and read in the page's own chunk: the route takes
 * the address as typed. The API checks them again.
 */

/**
 * The chips over the list besides the queue (*Open*, the default): matched, and closed. *Cleared*
 * (slice 14, a clearing journal) gets its chip with the Not buyer money sheet (PR 3).
 */
const VIEWS = UNMATCHED_STATUSES.filter(
  (s): s is Exclude<(typeof UNMATCHED_STATUSES)[number], 'open' | 'cleared'> =>
    s !== 'open' && s !== 'cleared',
)
export type UnmatchedView = (typeof VIEWS)[number]

export type UnmatchedSearch = {
  reason?: UnmatchedReason
  status?: UnmatchedView
  page?: number
  /** The payment whose details are open. */
  item?: string
  /** The sale picked in the open payment's match panel. */
  sale?: string
}

export function validateUnmatchedSearch(search: Record<string, unknown>): UnmatchedSearch {
  const item = uuidParam(search.item)
  return {
    reason: oneOf(search.reason, UNMATCHED_REASONS),
    status: oneOf(search.status, VIEWS),
    page: pageParam(search.page),
    item,
    sale: item ? uuidParam(search.sale) : undefined,
  }
}
