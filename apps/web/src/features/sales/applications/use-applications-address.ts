import { useOverlayHistory } from '@/lib/overlay-history'
import { applicationsRoute } from './applications-route'
import type { ApplicationsSearch } from './applications-search'

/** The Applications page's moves through its address: chips, search, sort, page and the sheet. */
export function useApplicationsAddress() {
  const navigate = applicationsRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: (prev: ApplicationsSearch) => ApplicationsSearch, replace = false) =>
    navigate({ search: patch, replace })
  return {
    /** Filters start the list again at page 1, replacing as filters do. */
    filter: (patch: Partial<ApplicationsSearch>) =>
      void go((prev) => ({ ...prev, ...patch, page: undefined }), true),
    page: (page: number) => void go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
    /** **Send again** on a row: the sheet opens on the new link (no unit or plan to name). */
    openSheet: () =>
      overlay.opened(
        go((prev) => ({
          ...prev,
          sheet: 'send',
          unit: undefined,
          type: undefined,
          plan: undefined,
        })),
      ),
    /** The review's **Decline** dialog or the done panel's **Reserve** sheet, closed by Back. */
    openReview: (sheet: 'decline' | 'reserve') =>
      overlay.opened(go((prev) => ({ ...prev, sheet }))),
    /** A sheet the person can't use: gone from the address without a step in history. */
    dropSheet: () =>
      void go(
        (prev) => ({
          ...prev,
          sheet: undefined,
          unit: undefined,
          type: undefined,
          plan: undefined,
        }),
        true,
      ),
    closeSheet: () =>
      overlay.close(
        () =>
          void go(
            (prev) => ({
              ...prev,
              sheet: undefined,
              unit: undefined,
              type: undefined,
              plan: undefined,
            }),
            true,
          ),
      ),
  }
}
