import { useOverlayHistory } from '@/lib/overlay-history'
import { receiptsRoute } from './receipts-route'
import type { ReceiptsSearch } from './receipts-search'

/** The Receipts pages' moves through their address: chips, search, page and sheets. */
export function useReceiptsAddress() {
  const navigate = receiptsRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: (prev: ReceiptsSearch) => ReceiptsSearch, replace = false) =>
    navigate({ search: patch, replace })
  return {
    /** Filters start the list again at page 1, replacing as filters do. */
    filter: (patch: Partial<ReceiptsSearch>) =>
      void go((prev) => ({ ...prev, ...patch, page: undefined }), true),
    page: (page: number) => void go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
    openSheet: (sheet: NonNullable<ReceiptsSearch['sheet']>) =>
      overlay.opened(go((prev) => ({ ...prev, sheet }))),
    closeSheet: () =>
      overlay.close(() => void go((prev) => ({ ...prev, sheet: undefined, sub: undefined }), true)),
    /** Record receipt: the subscription picked, kept in the address. */
    pickSubscription: (sub: string | undefined) => void go((prev) => ({ ...prev, sub }), true),
  }
}
