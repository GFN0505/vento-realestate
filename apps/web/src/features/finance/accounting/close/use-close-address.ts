import { useOverlayHistory } from '@/lib/overlay-history'
import { closeRoute } from './close-route'
import type { CloseSheet } from './close-search'

type Search = Record<string, unknown>

/** Month locking's moves through its address: the month on the card and the open sheet. */
export function useCloseAddress() {
  const navigate = closeRoute.useNavigate()
  const overlay = useOverlayHistory()
  return {
    /** A sheet over the page: Back closes it. */
    open: (sheet: CloseSheet) =>
      overlay.opened(navigate({ search: (prev: Search) => ({ ...prev, sheet }) })),
    close: () =>
      overlay.close(
        () =>
          void navigate({
            search: (prev: Search) => ({ ...prev, sheet: undefined }),
            replace: true,
          }),
      ),
    /** Takes a sheet out of the address without a history step (nothing was opened here). */
    clear: () =>
      void navigate({
        search: (prev: Search) => ({ ...prev, sheet: undefined }),
        replace: true,
      }),
    /** The card's Lock through; the first month stays out of the address. */
    through: (through: string | undefined) =>
      void navigate({ search: (prev: Search) => ({ ...prev, through }), replace: true }),
  }
}
