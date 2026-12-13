import { reservationEndsWords } from '@vento/shared'

const LAGOS: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Africa/Lagos',
}

/** "12 Dec, 14:00" in Lagos time: a hold ends at a moment, not on a date. */
export const heldUntilText = (iso: string) => new Date(iso).toLocaleString('en-GB', LAGOS)

/** "Reserved for Ifeoma Nnaji · ends in 31 h". */
export const holdLine = (h: { buyer: { name: string }; heldUntil: string }, now = new Date()) =>
  `Reserved for ${h.buyer.name} · ${reservationEndsWords(new Date(h.heldUntil), now)}`

/** "72 hours", "1 day"? Hours read plainer at a desk and on site: always hours. */
export const hoursText = (h: number) => `${h} ${h === 1 ? 'hour' : 'hours'}`
