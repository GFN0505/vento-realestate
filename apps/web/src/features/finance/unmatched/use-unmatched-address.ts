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
  const closed = {
    item: undefined,
    line: undefined,
    sale: undefined,
    sheet: undefined,
    journal: undefined,
  } as const
  const leave = { page: undefined, ...closed }
  return {
    /** A reason starts the list again at page 1, replacing as filters do; the open payment goes. */
    reason: (reason: UnmatchedSearch['reason']) => void go({ reason, ...leave }, true),
    /** *Open*, *Matched* or *Closed*: as a filter. */
    status: (status: UnmatchedSearch['status']) => void go({ status, ...leave }, true),
    page: (page: number) => void go({ page: page > 1 ? page : undefined, ...closed }),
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
    close: () => overlay.close(() => void go(closed, true)),
    /** Paystack or Bank statements (slice 14): a new list, as a filter. */
    source: (source: UnmatchedSearch['source']) =>
      void go({ source, reason: undefined, status: undefined, ...leave }, true),
    /** A bank statement line's sheet; Back closes it. */
    line: (line: string) => overlay.opened(go({ ...closed, line })),
    /** The bank lines' *Open* or *Matched*. */
    lineStatus: (matched: boolean) =>
      void go({ status: matched ? 'resolved' : undefined, ...leave }, true),
    /** The sale picked in the open line's match panel. */
    lineSale: (sale: string | undefined) => overlay.replaced(go({ sale }, true)),
    /** Not buyer money over the open payment or line, in its place. */
    notBuyer: (patch: { item: string } | { line: string }) =>
      overlay.replaced(go({ ...closed, ...patch, sheet: 'not-buyer-money' }, true)),
    /** Not buyer money or its journal closes; the payment beside the list stays picked. */
    closeSheet: () =>
      overlay.close(() => void go({ sheet: undefined, journal: undefined, sale: undefined }, true)),
    /** Its clearing journal takes the Not buyer money sheet's place. */
    journal: (journal: string) =>
      overlay.replaced(go({ sheet: undefined, sale: undefined, journal }, true)),
  }
}

export type UnmatchedAddress = ReturnType<typeof useUnmatchedAddress>
