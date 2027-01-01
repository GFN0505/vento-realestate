import { useOverlayHistory } from '@/lib/overlay-history'
import { transfersRoute } from './transfers-route'
import type { TransfersSearch, TransfersSheet } from './transfers-search'

/** Transfers to check's moves through its address: the view, the page, a notice and its sheets. */
export function useTransfersAddress() {
  const navigate = transfersRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: Partial<TransfersSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  const closed = { item: undefined, sheet: undefined } as const
  return {
    /** *Waiting*, *Received* or *Not in the bank*: as a filter, from page 1. */
    status: (status: TransfersSearch['status']) =>
      void go({ status, page: undefined, ...closed }, true),
    page: (page: number) => void go({ page: page > 1 ? page : undefined, ...closed }),
    /** A notice's sheet; Back closes it. */
    open: (item: string) => overlay.opened(go({ item, sheet: undefined })),
    /** Record receipt or Not in the bank, in the notice sheet's place; Back closes it. */
    sheet: (sheet: TransfersSheet) => overlay.replaced(go({ sheet }, true)),
    /** Back to the notice from its Record receipt or Not in the bank. */
    back: () => overlay.replaced(go({ sheet: undefined }, true)),
    close: () => overlay.close(() => void go(closed, true)),
    /** The top bar's company changed: the old company's page and notice go. */
    leaveScope: () => void go({ page: undefined, ...closed }, true),
  }
}

export type TransfersAddress = ReturnType<typeof useTransfersAddress>
