import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type Currency, moneyText } from '@vento/shared'
import { createContext, useContext } from 'react'
import type { PickerSource } from '@/features/finance/record/subscription-picker'
import { orpc } from '@/lib/orpc'

/**
 * The payment's company, a sale to leave out (the one that closed), and the money's currency: a
 * Paystack payment is naira; a bank statement line is its account's (Finance slice 14).
 */
export type MatchScope = { companyId: string; exclude: string | null; currency?: Currency }

export const MatchScopeContext = createContext<MatchScope>({ companyId: '', exclude: null })

/** The search's input: sales in the money's company and currency (the server narrows to 8). */
export const companySalesInput = (q: string, companyId: string, currency: Currency = 'NGN') => ({
  q,
  pageSize: 8,
  entityId: companyId,
  currency,
})

/**
 * **Find buyer**: Record receipt's search (buyer, phone, unit or SUB number; Finance create),
 * kept to the payment's company and currency, without the sale it couldn't go to. The server
 * refuses any other sale on match.
 */
export const useCompanySales: PickerSource = (q, enabled) => {
  const scope = useContext(MatchScopeContext)
  const found = useQuery({
    ...orpc.finance.receipts.subscriptions.queryOptions({
      input: companySalesInput(q, scope.companyId, scope.currency),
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
