import type { Currency } from '@vento/shared'
import { orpc } from '@/lib/orpc'

/** A sale's refund: the frozen quote, what's been paid back and what's left; null without one. */
export function refundQuery(subscriptionId: string) {
  return orpc.finance.refunds.get.queryOptions({
    input: { subscriptionId },
    staleTime: 30_000,
    retry: 1,
  })
}

/** The refund company's live accounts in the plan's currency (a company has a handful). */
export function refundAccountsQuery(entityId: string, currency: Currency) {
  return orpc.finance.collectionAccounts.list.queryOptions({
    input: { entityId, currency, archived: false, page: 1, pageSize: 100 },
    staleTime: 30_000,
    retry: 1,
  })
}
