import { oneOf, pageParam, textParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * Sales → Subscriptions' address (Sales slice 3 plan §8): `/sales/subscriptions?status=offered&q=ada`
 * and a subscription at `/sales/subscriptions/<id>`, with `?sheet=new&unit=…&buyer=…` for the New
 * subscription flow and `?sheet=extend`, `?sheet=record-receipt`, `?sheet=reissue-allocation`, `?sheet=upload-contract`, `?sheet=log-call`, `?sheet=remind`, `?sheet=record-refund`, `?sheet=cancel`, `?sheet=default`, `?sheet=reschedule` (with `&again=<requestId>`), `?sheet=requery` (Finance slice 12) or `?allocate=1` on a subscription, and `?sheet=reschedule-pick` on the list (slice 8). The company and project are the shell's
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
  // Slice 6: worked out on read, the same rule as Home's queue.
  'ready_to_allocate',
  // Slice 7: ended sales with refund still to pay (shown with Finance view and `finance`).
  'refund_due',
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
   * **New subscription** (list), **Extend offer**, the project's **Letter terms**, **Record
   * receipt** or **Upload signed contract** (a subscription).
   */
  sheet?:
    | 'new'
    | 'extend'
    | 'letter-terms'
    | 'record-receipt'
    | 'reissue-allocation'
    | 'upload-contract'
    | 'log-call'
    | 'remind'
    | 'record-refund'
    | 'cancel'
    | 'default'
    | 'reschedule'
    | 'reschedule-pick'
    | 'requery'
  /** Slice 8: **Ask again**: the expired reschedule request whose inputs fill the sheet. */
  again?: string
  /** Issue allocation letter's confirm (Home's queue links here with `?allocate=1`). */
  allocate?: 1
  /** Ask brick 2: an answer's link lands on the sale's Activity section, then drops this. */
  activity?: 1
  /** The unit and buyer the flow starts with. */
  unit?: string
  buyer?: string
  /** The plan the flow starts on (an application named one), when the project still offers it. */
  plan?: string
}

export function validateSubscriptionsSearch(search: Record<string, unknown>): SubscriptionsSearch {
  const sheet = oneOf(search.sheet, [
    'new',
    'extend',
    'letter-terms',
    'record-receipt',
    'reissue-allocation',
    'upload-contract',
    // Slice 7: the sale's Log call and Send reminder.
    'log-call',
    'remind',
    // Slice 7: Record refund payment (Finance home's queue links here).
    'record-refund',
    // Slice 7: Cancel subscription and Mark as defaulted (the end sheet).
    'cancel',
    'default',
    // Slice 8: Reschedule plan on a subscription, and ⌘K's picker on the list (PR 6).
    'reschedule',
    'reschedule-pick',
    // Finance slice 12: Check for a missed transfer, from the payments card's ⋯.
    'requery',
  ] as const)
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
    again: sheet === 'reschedule' ? uuidParam(search.again) : undefined,
    allocate: search.allocate === 1 || search.allocate === '1' ? 1 : undefined,
    activity: search.activity === 1 || search.activity === '1' ? 1 : undefined,
  }
}
