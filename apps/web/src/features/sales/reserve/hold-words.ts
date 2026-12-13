import { reservationEndsWords } from '@vento/shared'

const LAGOS: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Africa/Lagos',
}

const yearIn = (d: Date) => d.toLocaleString('en-GB', { year: 'numeric', timeZone: 'Africa/Lagos' })

/**
 * "12 Dec, 14:00" in Lagos time: a hold ends at a moment, not on a date. Into next year it says
 * so: "2 Jan 2027, 14:00".
 */
export const heldUntilText = (iso: string, now = new Date()) => {
  const at = new Date(iso)
  const year = yearIn(at) !== yearIn(now)
  return at.toLocaleString('en-GB', year ? { ...LAGOS, year: 'numeric' } : LAGOS)
}

/** "Reserved for Ifeoma Nnaji · ends in 31 h". */
export const holdLine = (h: { buyer: { name: string }; heldUntil: string }, now = new Date()) =>
  `Reserved for ${h.buyer.name} · ${reservationEndsWords(new Date(h.heldUntil), now)}`

/** "72 hours", "1 day"? Hours read plainer at a desk and on site: always hours. */
export const hoursText = (h: number) => `${h} ${h === 1 ? 'hour' : 'hours'}`
