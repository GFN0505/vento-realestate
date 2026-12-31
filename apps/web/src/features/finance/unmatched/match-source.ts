import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { moneyText } from '@vento/shared'
import { createContext, useContext } from 'react'
import type { PickerSource } from '@/features/finance/record/subscription-picker'
import { orpc } from '@/lib/orpc'

/** The payment's company and a sale to leave out (the one that closed). */
export type MatchScope = { companyId: string; exclude: string | null }

export const MatchScopeContext = createContext<MatchScope>({ companyId: '', exclude: null })

/** The search's input: naira sales in the payment's company (the server narrows before its 8). */
export const companySalesInput = (q: string, companyId: string) => ({
  q,
  pageSize: 8,
  entityId: companyId,
  currency: 'NGN' as const,
})

/**
 * **Find buyer**: Record receipt's search (buyer, phone, unit or SUB number; Finance create),
 * kept to naira sales in the payment's company, without the sale it couldn't go to. The server
 * refuses any other sale on match.
 */
export const useCompanySales: PickerSource = (q, enabled) => {
  const scope = useContext(MatchScopeContext)
  const found = useQuery({
    ...orpc.finance.receipts.subscriptions.queryOptions({
      input: companySalesInput(q, scope.companyId),
      staleTime: 30_000,
      placeholderData: keepPreviousData,
    }),
    enabled,
  })
  const items = (found.data?.items ?? []).filter((s) => s.id !== scope.exclude)
  return {
    items: items.map((s) => ({
      id: s.id,
      title: s.buyerName,
      line: `${s.number} · ${s.projectName} ${s.unitNumber}`,
      aside: { label: 'Balance', value: moneyText(s.balance, s.currency) },
    })),
    fetching: found.isFetching,
    error: found.isError ? found.error : null,
  }
}
