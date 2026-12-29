import type { FxCurrency } from '@vento/shared'
import { useOverlayHistory } from '@/lib/overlay-history'
import { revaluationRoute } from './revaluation-route'
import { pickKey, type RevaluationSheet } from './revaluation-search'

type Search = Record<string, unknown>

const NO_SHEET = { sheet: undefined, currency: undefined, run: undefined } as const
const NO_PICKS = { gbp: undefined, usd: undefined, eur: undefined } as const

/** Revaluation's moves through its address: the date, the picked rates and the sheets. */
export function useRevaluationAddress() {
  const navigate = revaluationRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: (prev: Search) => Search, replace = false) =>
    navigate({ search: patch, replace })
  return {
    /** Another date: its own rates, so the picks go. Replaces, as a filter does. */
    date: (on: string) => void go((prev) => ({ ...prev, ...NO_PICKS, ...NO_SHEET, on }), true),
    /** The date the page chose, written into the address (a run posted on it). Replaces. */
    pin: (on: string) => void go((prev) => ({ ...prev, on }), true),
    /** **Change**: a picked rate, or back to the one offered (undefined). */
    pick: (currency: FxCurrency, rateId: string | undefined) =>
      void go((prev) => ({ ...prev, [pickKey(currency)]: rateId }), true),
    /** A sheet over the page: Back closes it. */
    open: (sheet: RevaluationSheet, extra: { currency?: FxCurrency; run?: string } = {}) =>
      overlay.opened(go((prev) => ({ ...prev, ...NO_SHEET, sheet, ...extra }))),
    close: () => overlay.close(() => void go((prev) => ({ ...prev, ...NO_SHEET }), true)),
    /** Takes a sheet out of the address without a history step (it can't open). */
    dropSheet: () => void go((prev) => ({ ...prev, ...NO_SHEET }), true),
  }
}

export type RevaluationAddress = ReturnType<typeof useRevaluationAddress>
