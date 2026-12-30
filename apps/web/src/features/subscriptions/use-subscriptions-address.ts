import { useOverlayHistory } from '@/lib/overlay-history'
import { subscriptionsRoute } from './subscriptions-route'
import type { SubscriptionsSearch } from './subscriptions-search'

/** The Subscriptions pages' moves through their address: chips, search, sort, page and sheets. */
export function useSubscriptionsAddress() {
  const navigate = subscriptionsRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: (prev: SubscriptionsSearch) => SubscriptionsSearch, replace = false) =>
    navigate({ search: patch, replace })
  return {
    /** Filters start the list again at page 1, replacing as filters do. */
    filter: (patch: Partial<SubscriptionsSearch>) =>
      void go((prev) => ({ ...prev, ...patch, page: undefined }), true),
    page: (page: number) => void go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
    openNew: (start: { unit?: string; buyer?: string }) =>
      overlay.opened(go((prev) => ({ ...prev, sheet: 'new', ...start }))),
    openExtend: () => overlay.opened(go((prev) => ({ ...prev, sheet: 'extend' }))),
    openLetterTerms: () => overlay.opened(go((prev) => ({ ...prev, sheet: 'letter-terms' }))),
    openRecordReceipt: () => overlay.opened(go((prev) => ({ ...prev, sheet: 'record-receipt' }))),
    openReissue: () => overlay.opened(go((prev) => ({ ...prev, sheet: 'reissue-allocation' }))),
    openUploadContract: () => overlay.opened(go((prev) => ({ ...prev, sheet: 'upload-contract' }))),
    openLogCall: () => overlay.opened(go((prev) => ({ ...prev, sheet: 'log-call' }))),
    openRemind: () => overlay.opened(go((prev) => ({ ...prev, sheet: 'remind' }))),
    openRecordRefund: () => overlay.opened(go((prev) => ({ ...prev, sheet: 'record-refund' }))),
    /** Finance slice 12: Check for a missed transfer. */
    openRequery: () => overlay.opened(go((prev) => ({ ...prev, sheet: 'requery' }))),
    /** Cancel subscription, Mark as defaulted or Reschedule plan (`?sheet=cancel|default|reschedule`). */
    openEnd: (kind: 'cancel' | 'default' | 'reschedule') =>
      overlay.opened(go((prev) => ({ ...prev, sheet: kind }))),
    openAllocate: () => overlay.opened(go((prev) => ({ ...prev, allocate: 1 }))),
    closeAllocate: () =>
      overlay.close(() => void go((prev) => ({ ...prev, allocate: undefined }), true)),
    closeSheet: () =>
      overlay.close(
        () =>
          void go(
            (prev) => ({
              ...prev,
              sheet: undefined,
              unit: undefined,
              buyer: undefined,
              again: undefined,
            }),
            true,
          ),
      ),
    /** A `?sheet=` that can't open here (the sale ended, or no right): out of the address. */
    dropSheet: () => void go((prev) => ({ ...prev, sheet: undefined, again: undefined }), true),
    /** **Ask again**'s request can't fill the sheet: the sheet stays, on the usual values. */
    dropAgain: () => void go((prev) => ({ ...prev, again: undefined }), true),
    /** Inside the flow: the unit or buyer picked so far, kept in the address. */
    pick: (patch: { unit?: string; buyer?: string }) =>
      void go((prev) => ({ ...prev, ...patch }), true),
  }
}
