import { UNMATCHED_REASONS, type UnmatchedReason } from '@vento/shared'
import { oneOf, pageParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Unmatched money in's address (Finance slice 12 plan §7): `/finance/unmatched?reason=sale_closed`
 * with `&item=<id>` for one payment's details and `&page=2`. The company is the shell's `?entity`.
 * Hand-written and read in the page's own chunk: the route takes the address as typed. The API
 * checks them again.
 */

export type UnmatchedSearch = {
  reason?: UnmatchedReason
  page?: number
  /** The payment whose details are open. */
  item?: string
}

export function validateUnmatchedSearch(search: Record<string, unknown>): UnmatchedSearch {
  return {
    reason: oneOf(search.reason, UNMATCHED_REASONS),
    page: pageParam(search.page),
    item: uuidParam(search.item),
  }
}
