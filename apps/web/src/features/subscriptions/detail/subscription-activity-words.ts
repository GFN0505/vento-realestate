import {
  type ApprovalActionKey,
  RESCHEDULE_WORDS,
  type SubscriptionActivityEvent,
} from '@vento/shared'

// The sale's Activity lines (Sales slice 8 plan §6): the server's plain words for every event,
// except a reschedule's own, which read as the spec writes them. An expired request's note is
// the server's, as stored: it is neutral by construction (security L1, owner's decision), so it
// never names AML, held cash or a receipt, and nothing here adds those words.

export const RESCHEDULE_ACTION: ApprovalActionKey = 'sales.schedule.reschedule'

const REQUESTED = 'sales.schedule.reschedule_requested'
const RESCHEDULED = 'sales.schedule.rescheduled'

/** Lines the spec's copy table doesn't spell out (logged in CHANGES). */
export const ACTIVITY_EXTRA_WORDS = {
  expired: 'Reschedule request expired',
  cancelled: 'Reschedule request cancelled',
  rejected: 'Reschedule request rejected',
} as const

const isReschedule = (e: SubscriptionActivityEvent) =>
  e.action === REQUESTED || e.action === RESCHEDULED || e.approval?.actionKey === RESCHEDULE_ACTION

/** The audit's words for the rows a reschedule voided (`paymentsWhat.scheduleVoided`). */
const ROWS_REPLACED = 'Replaced the unpaid rows with a new schedule'
const APPROVED_BY = ' · approved by '

/**
 * What the card lists: each event once (a page that shifted while **Show more** loaded can repeat
 * one), without the voided-rows line a reschedule writes beside its own (it says the same thing).
 */
export function visibleEvents(
  pages: readonly { items: readonly SubscriptionActivityEvent[] }[],
): SubscriptionActivityEvent[] {
  const seen = new Set<string>()
  const out: SubscriptionActivityEvent[] = []
  for (const e of pages.flatMap((p) => p.items)) {
    if (seen.has(e.id)) continue
    seen.add(e.id)
    if (e.action === 'sales.schedule.voided' && e.what === ROWS_REPLACED) continue
    out.push(e)
  }
  return out
}

/**
 * The title, note and who of one event: the spec's words for a reschedule, the server's
 * otherwise. An applied reschedule is the approvers' doing, so they are named, not the asker.
 * An expiry keeps a plain title: the server's note says why, and **Ask again** is the action.
 */
export function activityLine(e: SubscriptionActivityEvent): {
  title: string
  note: string | null
  by?: string
} {
  if (e.action === REQUESTED)
    return { title: RESCHEDULE_WORDS.activity.asked(e.actor.name), note: null }
  if (e.action === RESCHEDULED) {
    const by = e.what.split(APPROVED_BY)[1]
    return { title: e.what, note: null, ...(by ? { by } : {}) }
  }
  if (e.approval?.actionKey !== RESCHEDULE_ACTION) return { title: e.what, note: null }
  switch (e.action) {
    case 'approval.expired':
      return { title: ACTIVITY_EXTRA_WORDS.expired, note: e.approval.note }
    case 'approval.cancelled':
      return { title: ACTIVITY_EXTRA_WORDS.cancelled, note: null }
    case 'approval.rejected':
      return { title: ACTIVITY_EXTRA_WORDS.rejected, note: null }
    default:
      return { title: e.what, note: null }
  }
}

/**
 * The request **Ask again** re-sends: the newest reschedule event on the page, when it is an
 * expired request. An older expiry that a later request or approval replaced offers nothing.
 */
export function askAgainRequestId(items: readonly SubscriptionActivityEvent[]): string | null {
  const latest = items.find(isReschedule)
  if (latest?.action !== 'approval.expired' || !latest.approval) return null
  return latest.approval.requestId
}
