import { MANUAL_REMINDERS_MAX, type OverdueRow } from '@vento/shared'
import { useCallback, useState } from 'react'

type Picked = { name: string; hasEmail: boolean }

/**
 * The buyers picked for **Send reminder**: kept across pages (up to 50, question 8) and let go
 * when the filters change, so nothing picked is ever out of sight without the page saying so.
 */
export function useOverdueSelection() {
  const [picked, setPicked] = useState<ReadonlyMap<string, Picked>>(new Map())
  const full = picked.size >= MANUAL_REMINDERS_MAX
  const set = (next: Map<string, Picked>) => setPicked(next)
  // Stable, so the page can let the picked buyers go from an effect.
  const clear = useCallback(() => setPicked(new Map()), [])
  return {
    ids: [...picked.keys()],
    size: picked.size,
    full,
    /** Of those picked, how many have no email: they'd be skipped. */
    noEmail: [...picked.values()].filter((p) => !p.hasEmail).length,
    has: (id: string) => picked.has(id),
    toggle(row: OverdueRow) {
      const next = new Map(picked)
      if (next.has(row.subscriptionId)) next.delete(row.subscriptionId)
      else if (!full) next.set(row.subscriptionId, { name: row.buyer.name, hasEmail: row.hasEmail })
      set(next)
    },
    /** The header's box: picks the page's rows up to the limit, or lets them all go. */
    togglePage(rows: readonly OverdueRow[]) {
      const next = new Map(picked)
      const all = rows.every((r) => next.has(r.subscriptionId))
      for (const r of rows) {
        if (all) next.delete(r.subscriptionId)
        else if (next.size < MANUAL_REMINDERS_MAX)
          next.set(r.subscriptionId, { name: r.buyer.name, hasEmail: r.hasEmail })
      }
      set(next)
    },
    pageState(rows: readonly OverdueRow[]): boolean | 'indeterminate' {
      const on = rows.filter((r) => picked.has(r.subscriptionId)).length
      return on === 0 ? false : on === rows.length ? true : 'indeterminate'
    },
    /** Just this buyer (Send reminder from a row's ⋯). */
    only(row: OverdueRow) {
      set(new Map([[row.subscriptionId, { name: row.buyer.name, hasEmail: row.hasEmail }]]))
    },
    clear,
  }
}

export type OverdueSelection = ReturnType<typeof useOverdueSelection>
