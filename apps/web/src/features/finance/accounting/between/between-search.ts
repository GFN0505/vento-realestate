import { EARLIEST_DATE, lagosTodayIso } from '@vento/shared'
import { dateParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Between companies' address (Finance slice 5 plan §7):
 * `/finance/accounting/between-companies?entity=&asAt=`. Today stays out of it. The top bar's
 * company narrows the pairs to those touching it; All companies shows every pair. Hand-written,
 * read in the page's own chunk.
 */

export type BetweenSearch = { asAt?: string }

export function validateBetweenSearch(search: Record<string, unknown>): BetweenSearch {
  const asAt = dateParam(search.asAt)
  return { asAt: asAt && asAt >= EARLIEST_DATE ? asAt : undefined }
}

/** The input the address stands for. */
export function betweenInputOf(
  search: Record<string, unknown>,
  today = lagosTodayIso(),
): { asAt: string; entityId?: string } {
  const entityId = uuidParam(search.entity)
  return {
    asAt: validateBetweenSearch(search).asAt ?? today,
    ...(entityId && { entityId }),
  }
}
