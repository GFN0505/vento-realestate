import { useOverlayHistory } from '@/lib/overlay-history'
import { integrationsRoute } from './integrations-route'
import type {
  AccountsChip,
  IntegrationsSearch,
  IntegrationsSheet,
  SettlementsChip,
} from './paystack-search'

type Search = IntegrationsSearch & { entity?: string }

/** Integrations' moves through its address: the sheets, buyers' accounts and settlements. */
export function useIntegrationsAddress() {
  const navigate = integrationsRoute.useNavigate()
  const overlay = useOverlayHistory()
  const go = (patch: (prev: Search) => Search, replace = false) =>
    navigate({ search: patch as never, replace })
  const sheetClosed = (prev: Search): Search => ({
    ...prev,
    sheet: undefined,
    ...(prev.panel ? {} : { company: undefined }),
  })
  return {
    openSheet: (sheet: IntegrationsSheet, company: string) =>
      overlay.opened(
        go((prev) => ({
          entity: prev.entity,
          sheet,
          company,
          panel: undefined,
          status: undefined,
          show: undefined,
        })),
      ),
    /** ⌘K's Connect Paystack, resolved to a company once the cards have loaded. */
    pickCompany: (company: string) => void go((prev) => ({ ...prev, company }), true),
    closeSheet: () => overlay.close(() => void go(sheetClosed, true)),
    /** **Show**: on the chip that has buyers in it (`failed` is the default, left out). */
    openPanel: (company: string, status: AccountsChip = 'failed') =>
      overlay.opened(
        go((prev) => ({
          entity: prev.entity,
          panel: 'accounts',
          company,
          status: status === 'failed' ? undefined : status,
        })),
      ),
    /** Paystack settlements (Finance slice 13): *Flagged* by default, left out of the address. */
    openSettlements: (company: string, chip: SettlementsChip = 'flagged') =>
      overlay.opened(
        go((prev) => ({
          entity: prev.entity,
          panel: 'settlements',
          company,
          show: chip === 'all' ? 'all' : undefined,
        })),
      ),
    settlementsChip: (chip: SettlementsChip) =>
      void go(
        (prev) => ({ ...prev, show: chip === 'all' ? 'all' : undefined, page: undefined }),
        true,
      ),
    chip: (status: AccountsChip) =>
      void go(
        (prev) => ({
          ...prev,
          status: status === 'failed' ? undefined : status,
          page: undefined,
        }),
        true,
      ),
    page: (page: number) => void go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
    closePanel: () =>
      overlay.close(
        () =>
          void go(
            (prev) => ({
              entity: prev.entity,
            }),
            true,
          ),
      ),
  }
}
