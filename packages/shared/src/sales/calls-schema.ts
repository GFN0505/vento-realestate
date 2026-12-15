import { z } from 'zod'
import { id, isoDate } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import { addDays, lagosTodayIso } from '../projects/days'
import { CALL_NOTE_MAX, CALL_OUTCOMES, PROMISE_MAX_DAYS } from './catalog'

// Calls (Sales slice 7 plan §2, question 10): a logged contact with the buyer about one sale,
// append-only (a wrong log is corrected by logging another). A promise to pay is a date from
// today to 30 days ahead in Lagos; the newest promise on a sale wins. *Disputes* pauses nothing.

export const callOutcome = z.enum(CALL_OUTCOMES)

export const PROMISE_DATE_MESSAGE = `Pick a date in the next ${PROMISE_MAX_DAYS} days`

/** Whether a promise date is within the window, counted from `today` (Lagos). */
export function promiseDateFits(promiseOn: string, today: string = lagosTodayIso()): boolean {
  return promiseOn >= today && promiseOn <= addDays(today, PROMISE_MAX_DAYS)
}

const callNote = z
  .string()
  .trim()
  .max(CALL_NOTE_MAX, { message: `Use ${CALL_NOTE_MAX} characters or fewer` })
  .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
  // A blank note is no note.
  .transform((v) => (v === '' ? undefined : v))

export const logCallInput = z
  .strictObject({
    subscriptionId: id,
    outcome: callOutcome,
    note: callNote.optional(),
    /** Required exactly for *Promised to pay*. */
    promiseOn: isoDate.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.outcome === 'promised_to_pay' && !v.promiseOn) {
      ctx.addIssue({
        code: 'custom',
        path: ['promiseOn'],
        message: 'Pick the date they promised to pay',
      })
      return
    }
    if (v.outcome !== 'promised_to_pay' && v.promiseOn) {
      ctx.addIssue({
        code: 'custom',
        path: ['promiseOn'],
        message: 'Only a promise to pay has a date',
      })
      return
    }
    if (v.promiseOn && !promiseDateFits(v.promiseOn)) {
      ctx.addIssue({ code: 'custom', path: ['promiseOn'], message: PROMISE_DATE_MESSAGE })
    }
  })
export type LogCallInput = z.input<typeof logCallInput>

export const salesCall = z.object({
  id,
  subscriptionId: id,
  outcome: callOutcome,
  /** Never in the audit trail or logs: it can hold anything the buyer said. */
  note: z.string().nullable(),
  promiseOn: isoDate.nullable(),
  loggedBy: z.object({ id, name: z.string() }),
  createdAt: z.iso.datetime(),
})
export type SalesCall = z.infer<typeof salesCall>

export const contactHistoryInput = z.strictObject({ subscriptionId: id })

/**
 * The sale's *Calls and reminders* card, newest first (up to 10). Reminders join in payments
 * slice 4 (`kind: 'reminder'`), so the item is a union on `kind`.
 */
export const contactHistoryItem = z.discriminatedUnion('kind', [
  salesCall.extend({ kind: z.literal('call') }),
])
export const contactHistory = z.object({
  items: z.array(contactHistoryItem),
  /** The sale's promise: the newest promise's date while it is today or later, else null. */
  promiseOn: isoDate.nullable(),
})
export type ContactHistory = z.infer<typeof contactHistory>
