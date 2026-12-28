import { useQueries } from '@tanstack/react-query'
import type { CloseChecklist, OverviewRow } from '@vento/shared'
import { closeChecklistQuery } from './close-queries'

/** One company's checklist on All companies: loading, there, or failed (with Try again). */
export type RowList = {
  list: CloseChecklist | undefined
  failed: boolean
  retrying: boolean
  retry: () => void
}

/**
 * Each lockable company's checklist for the month it would lock, read in parallel (plan §7: "each
 * row's checklist loads on its own, skeleton in place"). Keyed by company.
 */
export function useOverviewLists(rows: readonly OverviewRow[] | undefined): Map<string, RowList> {
  const asked = (rows ?? []).flatMap((r) =>
    r.next ? [{ id: r.entityId, through: r.next.through }] : [],
  )
  const results = useQueries({
    queries: asked.map((a) => closeChecklistQuery(a.id, a.through)),
  })
  const out = new Map<string, RowList>()
  asked.forEach((a, i) => {
    const q = results[i]
    if (!q) return
    out.set(a.id, {
      list: q.data,
      failed: q.isError && !q.data,
      retrying: q.isFetching,
      retry: () => void q.refetch(),
    })
  })
  return out
}
