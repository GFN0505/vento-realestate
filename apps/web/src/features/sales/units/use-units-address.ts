import { useOverlayHistory } from '@/lib/overlay-history'
import { unitsRoute } from './units-route'
import type { UnitsSearch, UnitsSheet } from './units-search'

/** The Units page's moves through its address: view, chips, search, sort, page and sheets. */
export function useUnitsAddress() {
  const navigate = unitsRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: (prev: UnitsSearch) => UnitsSearch, replace = false) =>
    navigate({ search: patch, replace })
  return {
    /** Filters and the view start the list again at page 1, replacing as filters do. */
    filter: (patch: Partial<UnitsSearch>) =>
      void go((prev) => ({ ...prev, ...patch, page: undefined }), true),
    page: (page: number) => void go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
    clear: () =>
      void go(
        (prev) => ({ ...prev, type: undefined, status: undefined, q: undefined, page: undefined }),
        true,
      ),
    openUnit: (unit: string) => overlay.opened(go((prev) => ({ ...prev, unit, sheet: undefined }))),
    closeUnit: () => overlay.close(() => void go((prev) => ({ ...prev, unit: undefined }), true)),
    openSheet: (sheet: UnitsSheet) => overlay.opened(go((prev) => ({ ...prev, sheet }))),
    /** Edit from the unit sheet takes the sheet's place; closing it shows the unit again. */
    editUnit: (unit: string) =>
      overlay.replaced(go((prev) => ({ ...prev, unit, sheet: 'edit' }), true)),
    closeEdit: () => void go((prev) => ({ ...prev, sheet: undefined }), true),
    closeSheet: () => overlay.close(() => void go((prev) => ({ ...prev, sheet: undefined }), true)),
  }
}

export type UnitsAddress = ReturnType<typeof useUnitsAddress>
