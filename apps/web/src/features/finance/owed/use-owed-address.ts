import type { OwedRow } from '@vento/shared'
import { useOverlayHistory } from '@/lib/overlay-history'
import { owedRoute } from './owed-route'
import type { OwedSearch } from './owed-search'

/** Buyers who owe's moves through its address: chips, search, sort, page and the sheet. */
export function useOwedAddress() {
  const navigate = owedRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: Partial<OwedSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  return {
    /** Filters start the list again at page 1, replacing as filters do. */
    filter: (patch: Partial<OwedSearch>) => void go({ ...patch, page: undefined }, true),
    page: (page: number) => void go({ page: page > 1 ? page : undefined }),
    remind: (row: OwedRow) => overlay.opened(go({ sheet: 'remind', sale: row.subscriptionId })),
    close: () => overlay.close(() => void go({ sheet: undefined, sale: undefined }, true)),
  }
}
