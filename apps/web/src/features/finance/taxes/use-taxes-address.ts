import { useOverlayHistory } from '@/lib/overlay-history'
import { taxesRoute } from './taxes-route'
import type { PaymentsFilter, TaxesSearch } from './taxes-search'

type Search = TaxesSearch & { entity?: string }

/** Taxes' moves through its address: the month, the panels and the sheets. */
export function useTaxesAddress() {
  const navigate = taxesRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: (prev: Search) => Search, replace = false) =>
    navigate({ search: patch as never, replace })
  const closed = (prev: Search): Search => ({
    ...prev,
    sheet: undefined,
    period: undefined,
    remittance: undefined,
  })
  return {
    /** Another month: its panels close, as they belong to the month left. */
    month: (month: string) =>
      void go((prev) => ({
        entity: prev.entity,
        month,
      })),
    /**
     * The month the server opened on, written into the address (replacing it): later reads, the
     * sheets and focus stay on it, even once its WHT is all remitted.
     */
    pinMonth: (month: string) => void go((prev) => ({ ...prev, month }), true),
    togglePayments: (token: string, open: boolean) =>
      void go(
        (prev) => ({
          ...prev,
          payments: open ? token : undefined,
          filter: undefined,
          page: undefined,
        }),
        true,
      ),
    paymentsFilter: (filter: PaymentsFilter | undefined) =>
      void go((prev) => ({ ...prev, filter, page: undefined }), true),
    paymentsPage: (page: number) =>
      void go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
    toggleNotes: (remittanceId: string, open: boolean) =>
      void go((prev) => ({ ...prev, notes: open ? remittanceId : undefined }), true),
    openRemit: (token: string) =>
      overlay.opened(go((prev) => ({ ...closed(prev), sheet: 'remit', period: token }))),
    /** ⌘K's Record WHT remittance, resolved to a period once the month has loaded. */
    pickRemit: (token: string) =>
      void go((prev) => ({ ...closed(prev), sheet: 'remit', period: token }), true),
    openReverse: (remittanceId: string) =>
      overlay.opened(
        go((prev) => ({ ...closed(prev), sheet: 'reverse', remittance: remittanceId })),
      ),
    closeSheet: () => overlay.close(() => void go(closed, true)),
  }
}
