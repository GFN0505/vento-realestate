import { useOverlayHistory } from '@/lib/overlay-history'
import { billsRoute } from './bills-route'
import type { BillsSearch } from './bills-search'

/** The Bills pages' moves through their address: chips, search, filters, page and the sheet. */
export function useBillsAddress() {
  const navigate = billsRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: (prev: BillsSearch) => BillsSearch, replace = false) =>
    navigate({ search: patch, replace })
  return {
    /** Filters start the list again at page 1, replacing as filters do. */
    filter: (patch: Partial<BillsSearch>) =>
      void go((prev) => ({ ...prev, ...patch, page: undefined }), true),
    page: (page: number) => void go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
    openVoid: () => overlay.opened(go((prev) => ({ ...prev, sheet: 'void' }))),
    openPay: () => overlay.opened(go((prev) => ({ ...prev, sheet: 'pay' }))),
    openReverse: (payment: string) =>
      overlay.opened(go((prev) => ({ ...prev, sheet: 'reverse', payment }))),
    closeSheet: () =>
      overlay.close(
        () => void go((prev) => ({ ...prev, sheet: undefined, payment: undefined }), true),
      ),
    edit: () => void go((prev) => ({ ...prev, edit: true })),
    stopEditing: () => void go((prev) => ({ ...prev, edit: undefined }), true),
  }
}
