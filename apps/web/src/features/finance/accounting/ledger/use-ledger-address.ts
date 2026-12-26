import { ledgerRoute } from './ledger-route'
import type { LedgerSearch } from './ledger-search'

type Search = LedgerSearch & { entity?: string }

/** The account ledger's moves through its address. A new account or period starts at page 1. */
export function useLedgerAddress() {
  const navigate = ledgerRoute.useNavigate()
  const go = (patch: (prev: Search) => Search, replace = false) =>
    void navigate({ search: patch, replace })
  return {
    account: (account: string) =>
      go((prev) => ({ ...prev, account, bank: undefined, page: undefined })),
    period: (from: string, to: string) =>
      go((prev) => ({ ...prev, from, to, page: undefined }), true),
    page: (page: number) => go((prev) => ({ ...prev, page: page > 1 ? page : undefined })),
    /** A bank account named, or a page past the end, corrected: never a real address. */
    correct: (patch: Partial<LedgerSearch>) => go((prev) => ({ ...prev, ...patch }), true),
  }
}
