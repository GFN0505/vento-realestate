import { useOverlayHistory } from '@/lib/overlay-history'
import { unmatchedRoute } from './unmatched-route'
import type { UnmatchedSearch } from './unmatched-search'

/** Unmatched money in's moves through its address: the reason, the page and a payment. */
export function useUnmatchedAddress() {
  const navigate = unmatchedRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: Partial<UnmatchedSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  return {
    /** A reason starts the list again at page 1, replacing as filters do; the open payment goes. */
    reason: (reason: UnmatchedSearch['reason']) =>
      void go({ reason, page: undefined, item: undefined }, true),
    page: (page: number) => void go({ page: page > 1 ? page : undefined, item: undefined }),
    /**
     * A payment's details. On a phone they cover the page (a sheet), so Back closes them; on a
     * wider screen the panel beside the list just changes, replacing the entry.
     */
    open: (id: string, sheet: boolean) =>
      sheet ? overlay.opened(go({ item: id })) : void go({ item: id }, true),
    /** The top bar's company changed: the old company's page and payment go, replacing. */
    leaveScope: () => void go({ page: undefined, item: undefined }, true),
    close: () => overlay.close(() => void go({ item: undefined }, true)),
  }
}
