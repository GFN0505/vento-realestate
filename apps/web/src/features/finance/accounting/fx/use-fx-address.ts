import type { FxCurrency, FxRateSource } from '@vento/shared'
import { useOverlayHistory } from '@/lib/overlay-history'
import { fxRoute } from './fx-route'
import type { FxSearch, FxSheet } from './fx-search'

type Search = FxSearch & { entity?: string }

const NO_SHEET = {
  sheet: undefined,
  rate: undefined,
  newCurrency: undefined,
  newDate: undefined,
  newSource: undefined,
} as const

/** What Add rate opens filled with. */
export type AddPreset = { currency?: FxCurrency; date?: string; source?: FxRateSource }

const sheetOf = (sheet: FxSheet, extra: { rate?: string; preset?: AddPreset }) => ({
  ...NO_SHEET,
  sheet,
  rate: extra.rate,
  newCurrency: extra.preset?.currency,
  newDate: extra.preset?.date,
  newSource: extra.preset?.source,
})

/** FX rates' moves through its address: filters, pages and the sheets over the list. */
export function useFxAddress() {
  const navigate = fxRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: (prev: Search) => Search, replace = false) =>
    navigate({ search: patch, replace })
  return {
    /** Filters start again at page 1, replacing as filters do. */
    filter: (patch: Partial<FxSearch>) =>
      void go((prev) => ({ ...prev, ...patch, page: undefined }), true),
    clear: () =>
      void go(
        (prev) => ({
          entity: prev.entity,
          withdrawn: prev.withdrawn,
          sheet: prev.sheet,
          rate: prev.rate,
        }),
        true,
      ),
    page: (page: number) => void go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
    /** A page past the end, corrected: the address it replaces was never a real page. */
    correctPage: (page: number) =>
      void go((prev) => ({ ...prev, page: page > 1 ? page : undefined }), true),
    /** A sheet over the list: Back closes it. */
    open: (sheet: FxSheet, extra: { rate?: string; preset?: AddPreset } = {}) =>
      overlay.opened(go((prev) => ({ ...prev, ...sheetOf(sheet, extra) }))),
    /**
     * One sheet for another in the same history step (Add's **Correct it**, Withdraw's **Correct
     * it**). `show` narrows the list to the rate, so its row is there to open.
     */
    switchTo: (
      sheet: FxSheet,
      extra: { rate?: string; show?: { currency: FxCurrency; date: string } },
    ) =>
      overlay.replaced(
        go(
          (prev) => ({
            ...prev,
            ...(extra.show && {
              currency: extra.show.currency,
              from: extra.show.date,
              to: extra.show.date,
              page: undefined,
            }),
            ...sheetOf(sheet, { rate: extra.rate }),
          }),
          true,
        ),
      ),
    close: () => overlay.close(() => void go((prev) => ({ ...prev, ...NO_SHEET }), true)),
    /** Takes a sheet out of the address without a history step (it can't open). */
    dropSheet: () => void go((prev) => ({ ...prev, ...NO_SHEET }), true),
  }
}
