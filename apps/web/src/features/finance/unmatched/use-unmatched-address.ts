import { useOverlayHistory } from '@/lib/overlay-history'
import { unmatchedRoute } from './unmatched-route'
import type { UnmatchedSearch } from './unmatched-search'

/**
 * Unmatched money in's moves through its address: the view, the reason, the page, a payment and
 * the sale picked to match it to.
 */
export function useUnmatchedAddress() {
  const navigate = unmatchedRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: Partial<UnmatchedSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  const leave = { page: undefined, item: undefined, sale: undefined }
  return {
    /** A reason starts the list again at page 1, replacing as filters do; the open payment goes. */
    reason: (reason: UnmatchedSearch['reason']) => void go({ reason, ...leave }, true),
    /** *Open*, *Matched* or *Closed*: as a filter. */
    status: (status: UnmatchedSearch['status']) => void go({ status, ...leave }, true),
    page: (page: number) =>
      void go({ page: page > 1 ? page : undefined, item: undefined, sale: undefined }),
    /**
     * A payment's details. On a phone they cover the page (a sheet), so Back closes them; on a
     * wider screen the panel beside the list just changes, replacing the entry.
     */
    open: (id: string, sheet: boolean) =>
      sheet
        ? overlay.opened(go({ item: id, sale: undefined }))
        : void go({ item: id, sale: undefined }, true),
    /** Matched: the next open payment takes the sheet's place (or the sheet closes). */
    next: (id: string | undefined) =>
      id
        ? overlay.replaced(go({ item: id, sale: undefined }, true))
        : overlay.close(() => void go({ item: undefined, sale: undefined }, true)),
    /**
     * The sale picked in `item`'s match panel, or none (Change); Back still closes the sheet. The
     * payment is written too: beside the list the first one shows before any row is clicked, and
     * a sale is kept only with its payment.
     */
    sale: (sale: string | undefined, item: string) => overlay.replaced(go({ item, sale }, true)),
    /** The top bar's company changed: the old company's page and payment go, replacing. */
    leaveScope: () => void go(leave, true),
    close: () => overlay.close(() => void go({ item: undefined, sale: undefined }, true)),
  }
}

export type UnmatchedAddress = ReturnType<typeof useUnmatchedAddress>
