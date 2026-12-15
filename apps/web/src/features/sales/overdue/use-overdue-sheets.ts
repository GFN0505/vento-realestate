import type { OverdueRow } from '@vento/shared'
import { useEffect, useRef } from 'react'
import { useOverlayHistory } from '@/lib/overlay-history'
import { overdueRoute } from './overdue-route'
import type { OverdueSearch } from './overdue-search'
import type { OverdueSelection } from './use-overdue-selection'

type Args = {
  search: OverdueSearch
  selection: OverdueSelection
  /** This page's rows once the list has really loaded (not the previous page's). */
  rows: readonly OverdueRow[] | null
  /** The top bar's company and project: switching them lets the picked buyers go. */
  scope: string
}

/**
 * Overdue buyers' sheets in the address (`?sheet=log-call&sale=`, `?sheet=remind`). A link or
 * reload can carry a sheet with nothing behind it (no buyers picked, a sale no longer on the
 * page): that sheet is dropped from the address (replace) so it never springs open later. The
 * picked buyers go after a send once the sheet has closed, and whenever the top bar changes.
 */
export function useOverdueSheets({ search, selection, rows, scope }: Args) {
  const navigate = overdueRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: Partial<OverdueSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  const { sheet, sale } = search
  const calling = sheet === 'log-call' && rows ? rows.find((r) => r.subscriptionId === sale) : null
  const staleRemind = sheet === 'remind' && selection.size === 0
  const staleCall = sheet === 'log-call' && rows !== null && !calling
  const sent = useRef(false)
  const { clear } = selection

  useEffect(() => {
    if (staleRemind || staleCall)
      void navigate({
        search: (prev) => ({ ...prev, sheet: undefined, sale: undefined }),
        replace: true,
      })
  }, [staleRemind, staleCall, navigate])
  useEffect(() => {
    if (sheet !== 'remind' && sent.current) {
      sent.current = false
      clear()
    }
  }, [sheet, clear])
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the top bar's scope changes
  useEffect(() => clear(), [scope])

  return {
    go,
    calling: calling ?? null,
    openLogCall: (row: OverdueRow) =>
      overlay.opened(go({ sheet: 'log-call', sale: row.subscriptionId })),
    openRemind: () => overlay.opened(go({ sheet: 'remind' })),
    /** One buyer from the row's ⋯: just them, then the sheet. */
    remindOne: (row: OverdueRow) => {
      selection.only(row)
      overlay.opened(go({ sheet: 'remind' }))
    },
    close: () => overlay.close(() => void go({ sheet: undefined, sale: undefined }, true)),
    /** The send finished: the picked buyers go once the sheet has closed. */
    sent: () => {
      sent.current = true
    },
  }
}
