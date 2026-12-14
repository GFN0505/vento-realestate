import { oneOf, pageParam, textParam, uuidParam } from '@/lib/search-params'

/*
 * Sales → Subscriptions' address (Sales slice 3 plan §8): `/sales/subscriptions?status=offered&q=ada`
 * and a subscription at `/sales/subscriptions/<id>`, with `?sheet=new&unit=…&buyer=…` for the New
 * subscription flow and `?sheet=extend` or `?sheet=record-receipt` on a subscription. The company and project are the shell's
 * `?entity` and `?project`. Hand-written, values spelt out, and read in the pages' own chunk: the
 * route takes the address as typed, so none of this reaches Home's first load. The API checks
 * them again.
 */

export const SUBSCRIPTION_CHIP_VALUES = [
  'offered',
  'active',
  'overdue',
  'completed',
  'ended',
] as const
export type SubscriptionsChip = (typeof SUBSCRIPTION_CHIP_VALUES)[number]

export type SubscriptionsSearch = {
  /** The status chip; the API calls it `chip`. */
  status?: SubscriptionsChip
  q?: string
  /** Newest first is the bare address. */
  sort?: 'buyer' | 'price'
  dir?: 'asc' | 'desc'
  page?: number
  /**
   * **New subscription** (list), **Extend offer**, the project's **Letter terms** or **Record
   * receipt** (a subscription).
   */
  sheet?: 'new' | 'extend' | 'letter-terms' | 'record-receipt'
  /** The unit and buyer the flow starts with. */
  unit?: string
  buyer?: string
  /** The plan the flow starts on (an application named one), when the project still offers it. */
  plan?: string
}

export function validateSubscriptionsSearch(search: Record<string, unknown>): SubscriptionsSearch {
  const sheet = oneOf(search.sheet, ['new', 'extend', 'letter-terms', 'record-receipt'] as const)
  return {
    status: oneOf(search.status, SUBSCRIPTION_CHIP_VALUES),
    q: textParam(search.q, 60),
    sort: oneOf(search.sort, ['buyer', 'price'] as const),
    dir: oneOf(search.dir, ['asc', 'desc'] as const),
    page: pageParam(search.page),
    sheet,
    unit: sheet === 'new' ? uuidParam(search.unit) : undefined,
    buyer: sheet === 'new' ? uuidParam(search.buyer) : undefined,
    plan: sheet === 'new' ? uuidParam(search.plan) : undefined,
  }
}
