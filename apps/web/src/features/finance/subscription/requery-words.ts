import { dueDateText, PAID_ON_FUTURE_MESSAGE, paidOnBeforeSaleMessage } from '@vento/shared'

/* Check for a missed transfer's copy (Finance slice 12 plan §2 rule 14, §7). */

export const REQUERY_COPY = {
  title: 'Check for a missed transfer',
  paidOn: 'Paid on',
  ask: 'Ask Paystack',
  asking: 'Asking Paystack…',
  close: 'Close',
  cancel: 'Cancel',
  pickDay: 'Pick the day they paid',
  offline: "You're offline. Ask Paystack once you're back online.",
} as const

/** "Paystack looks again for a transfer into Adaeze Okonkwo's account on the day it was paid." */
export const requeryWhat = (buyer: string) =>
  `Paystack looks again for a transfer into ${buyer}'s own account on the day it was paid. It can be asked once every 10 minutes.`

/** "The day Adaeze says she paid." without guessing a pronoun. */
export const paidOnHint = (buyer: string) =>
  `The day ${buyer.split(' ')[0] ?? buyer} says the transfer was made.`

/** The field's own check, before anything is sent: what the server would refuse. */
export function paidOnError(
  paidOn: string,
  today: string,
  sale: { number: string; subscribedOn: string },
): string | null {
  if (!paidOn) return REQUERY_COPY.pickDay
  if (paidOn > today) return PAID_ON_FUTURE_MESSAGE
  if (paidOn < sale.subscribedOn) return paidOnBeforeSaleMessage(sale.number, sale.subscribedOn)
  return null
}

const LAGOS_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** "14:32", Lagos time, as the server's too-soon words say it. */
export const lagosTime = (at: Date) => LAGOS_TIME.format(at)

/** "Asked about 28 Dec 2026." under the result, so the day asked about stays in view. */
export const askedAbout = (paidOn: string) => `Asked about ${dueDateText(paidOn)}.`
