import type { QueryClient } from '@tanstack/react-query'
import { isMonthEnd, type RevaluationInput, type RevaluationPreview } from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'
import { picksOf, validateRevaluationSearch } from './revaluation-search'

/* Revaluation's reads (Finance slice 7 plan §7), shared by the page, its loader and the sheets. */

const STALE_MS = 30_000

/** The company's dates, last runs and history. */
export function revaluationCompanyQuery(entityId: string) {
  return orpc.accounting.fx.revaluation.company.queryOptions({
    input: { entityId },
    staleTime: STALE_MS,
    retry: 1,
  })
}

/**
 * The run as it would post now. A different rate for the same date keeps the last figures on
 * screen while the new ones read (dimmed); another date never shows the old date's figures.
 */
export function revaluationPreviewQuery(input: Required<RevaluationInput>) {
  return orpc.accounting.fx.revaluation.preview.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: (previous: RevaluationPreview | undefined) =>
      previous?.on === input.on && previous.entityId === input.entityId ? previous : undefined,
  })
}

/** A posted run with its stored inputs. */
export function revaluationRunQuery(id: string) {
  return orpc.accounting.fx.revaluation.run.queryOptions({
    input: { id },
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  })
}

/** Everything a run or a rate changes: the page, the checklist, the ledger views, balances. */
export const refreshAfterRun = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.accounting.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.finance.key() }),
  ])

/**
 * Not awaited: the skeleton shows at once; a failure shows Try again in place. With a date in
 * the address, the company and the preview read side by side, not one after the other.
 */
export function prefetchRevaluation(queryClient: QueryClient, search: Record<string, unknown>) {
  const entityId = uuidParam(search.entity)
  if (!entityId) return
  void queryClient.prefetchQuery(revaluationCompanyQuery(entityId))
  const s = validateRevaluationSearch(search)
  // Only a month-end is worth reading ahead: anything else the page replaces with its own date.
  if (s.on && isMonthEnd(s.on)) {
    void queryClient.prefetchQuery(
      revaluationPreviewQuery({ entityId, on: s.on, rates: picksOf(s) }),
    )
  }
}
