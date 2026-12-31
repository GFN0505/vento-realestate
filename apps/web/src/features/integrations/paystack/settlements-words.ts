import type { SettlementCheck, SettlementRow } from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDate, lagosDay } from '@vento/ui/lib/format'
import type { SettlementsChip } from './paystack-search'

// The Paystack settlements panel's and the card line's own words (Finance slice 13 plan §7). The
// checks' words are the API's (`settlement-words.ts` in `@vento/shared`).

export const SETTLEMENTS_COPY = {
  title: 'Paystack settlements',
  chipsLabel: 'Show settlements',
  readNow: 'Read settlements now',
  markExplained: 'Mark explained',
  saveExplained: 'Mark explained',
  loadError: "Paystack settlements couldn't load. Check your connection and try again.",
  // Explained ones aren't flagged any more, so "every one adds up" wouldn't be true.
  flaggedEmpty: 'No settlement needs a look.',
  explained: 'Explained',
  label: 'Settlements',
  notPosted: 'Not posted',
  unknownRefs: 'Payments Paystack couldn’t confirm',
} as const

export const SETTLEMENTS_CHIPS: readonly { value: SettlementsChip; label: string }[] = [
  { value: 'flagged', label: 'Flagged' },
  { value: 'all', label: 'All' },
]

/** Adds up in emerald; money missing or extra in rose; the rest wait for a look. */
export function checkTone(check: SettlementCheck): StatusTone {
  if (check === 'agrees') return 'emerald'
  if (check === 'differs') return 'rose'
  if (check === 'not_naira') return 'slate'
  return 'amber'
}

/** "12 payments" */
export const paymentsText = (n: number) => (n === 1 ? '1 payment' : `${n} payments`)

/** Only a settlement that doesn't add up takes a note, once. */
export const explainable = (s: Pick<SettlementRow, 'check' | 'explained'>) =>
  s.check !== 'agrees' && s.explained === null

const LAGOS_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** "Settlements read 06:02 today", or "… on 2 Jan 2027" (the day in words). */
export function readAtText(iso: string, now = new Date()): string {
  const at = new Date(iso)
  const day = lagosDay.format(at)
  const when =
    day === lagosDay.format(now) ? `${LAGOS_TIME.format(at)} today` : `on ${formatDate(iso)}`
  return `Settlements read ${when}`
}
