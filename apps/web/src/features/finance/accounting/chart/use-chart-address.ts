import type { AccountRow } from '@vento/shared'
import { useOverlayHistory } from '@/lib/overlay-history'
import { chartRoute } from './chart-route'
import type { ChartSearch } from './chart-search'

/** Chart of accounts' moves through its address: search, class, chips, page and the sheet. */
export function useChartAddress() {
  const navigate = chartRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: Partial<ChartSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  return {
    /** Filters start the list again at page 1, replacing as filters do. */
    filter: (patch: Partial<ChartSearch>) => void go({ ...patch, page: undefined }, true),
    page: (page: number) => void go({ page: page > 1 ? page : undefined }),
    add: () => overlay.opened(go({ sheet: 'add-account', account: undefined })),
    rename: (a: AccountRow) => overlay.opened(go({ sheet: 'rename', account: a.id })),
    close: () => overlay.close(() => void go({ sheet: undefined, account: undefined }, true)),
  }
}
