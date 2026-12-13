import { addDays, daysBetween, dueDateText, type SubscriptionDetail } from '@vento/shared'

/**
 * The dates Extend offer allows (plan §2): after the current offer date, by up to one offer period
 * (the first offer's length), and before the first instalment. The server checks the same.
 */
export function extendWindow(s: Pick<SubscriptionDetail, 'subscribedOn' | 'offer' | 'plan'>) {
  const period = Math.max(1, daysBetween(s.subscribedOn, s.offer.firstUntil))
  const min = addDays(s.offer.validUntil, 1)
  let max = addDays(s.offer.validUntil, period)
  const first = s.plan.firstInstalmentOn
  if (first && max >= first) max = addDays(first, -1)
  return { min, max, period, possible: max >= min }
}

/** What's wrong with the date, in the spec's words; null when it's fine. */
export function extendDateProblem(
  until: string,
  window: ReturnType<typeof extendWindow>,
  firstInstalmentOn: string | null,
): string | null {
  if (!until) return 'Pick the new date'
  if (until < window.min) return 'Pick a date after the current offer date.'
  if (firstInstalmentOn && until >= firstInstalmentOn) {
    return `The first instalment is due on ${dueDateText(firstInstalmentOn)}. Extend the offer to an earlier date.`
  }
  if (until > window.max) return `Extend by up to ${window.period} days.`
  return null
}
