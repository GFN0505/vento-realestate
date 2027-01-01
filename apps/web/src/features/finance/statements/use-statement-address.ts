import { getRouteApi } from '@tanstack/react-router'
import type { StatementTab } from '@vento/shared'
import { useOverlayHistory } from '@/lib/overlay-history'
import type { StatementSearch } from './statement-search'

export const statementRoute = getRouteApi(
  '/_app/_shell/finance/bank-accounts_/statements/$statementId',
)

const CLOSED = { line: undefined, sale: undefined, sheet: undefined, journal: undefined } as const

/**
 * The matching page's moves through its address: the tab and page (filters: they replace), a
 * line's sheet and the sale picked in it, the Not buyer money sheet over it, and a clearing
 * journal. Sheets opened from the page close with Back.
 */
export function useStatementAddress() {
  const navigate = statementRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: Partial<StatementSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  return {
    tab: (tab: StatementTab) =>
      void go({ tab: tab === 'exact' ? undefined : tab, page: undefined, ...CLOSED }, true),
    page: (page: number) => void go({ page: page > 1 ? page : undefined, ...CLOSED }),
    open: (line: string) => overlay.opened(go({ ...CLOSED, line })),
    notBuyer: (line: string) => overlay.opened(go({ ...CLOSED, line, sheet: 'not-buyer-money' })),
    sale: (sale: string | undefined) => overlay.replaced(go({ sale }, true)),
    /** Clear with a journal: the journal sheet takes the Not buyer money sheet's place. */
    journal: (journal: string) =>
      overlay.replaced(go({ sheet: undefined, sale: undefined, journal }, true)),
    close: () => overlay.close(() => void go(CLOSED, true)),
  }
}

export type StatementAddress = ReturnType<typeof useStatementAddress>
