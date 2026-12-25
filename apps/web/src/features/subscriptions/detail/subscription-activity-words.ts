import {
  activityLine,
  isReplacedRowsTwin,
  isRescheduleEvent,
  type SubscriptionActivityEvent,
} from '@vento/shared'

// The sale's Activity card (Sales slice 8 plan §6). The line words and the twin-line rule live in
// shared (`sales/activity-lines.ts`, Ask brick 2), so the card and Ask apply one rule; this file
// keeps what only the card does: de-duplicating pages and offering **Ask again**.

export { activityLine }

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
    if (isReplacedRowsTwin(e)) continue
    out.push(e)
  }
  return out
}

/**
 * The request **Ask again** re-sends: the newest reschedule event on the page, when it is an
 * expired request. An older expiry that a later request or approval replaced offers nothing.
 */
export function askAgainRequestId(items: readonly SubscriptionActivityEvent[]): string | null {
  const latest = items.find(isRescheduleEvent)
  if (latest?.action !== 'approval.expired' || !latest.approval) return null
  return latest.approval.requestId
}
