import type { WorkedOutKind } from '@vento/shared'
import { useOverlayHistory } from '@/lib/overlay-history'
import { openingRoute } from '../books-route'
import type { OpeningSearch } from './opening-search'

/** Opening balances' sheets through the address, so Back closes them and links can be shared. */
export function useOpeningAddress() {
  const navigate = openingRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: Partial<OpeningSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  const none = { sheet: undefined, line: undefined, kind: undefined }
  return {
    addLine: () => overlay.opened(go({ ...none, sheet: 'line' })),
    editLine: (id: string) => overlay.opened(go({ ...none, sheet: 'line', line: id })),
    importTb: () => overlay.opened(go({ ...none, sheet: 'import' })),
    worked: (kind: WorkedOutKind) => overlay.opened(go({ ...none, sheet: 'worked', kind })),
    close: () => overlay.close(() => void go(none, true)),
  }
}
