import { z } from 'zod'
import { id, isoDate } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import { REMINDER_KINDS, REMINDER_STATUSES } from '../payments/catalog'
import { addDays, lagosTodayIso } from '../projects/days'
import { CALL_NOTE_MAX, CALL_OUTCOMES, PROMISE_MAX_DAYS } from './catalog'

// Calls (Sales slice 7 plan §2, question 10): a logged contact with the buyer about one sale,
// append-only (a wrong log is corrected by logging another; only its note can be removed). A
// promise to pay is a date from today to 30 days ahead in Lagos. It holds while it is the sale's
// newest call: any later call ends it, so a mistaken promise is corrected by logging another.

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
  /**
   * Never in the audit trail or logs: it can hold anything the buyer said. Only for people who
   * chase buyers (Sales create or edit); null for everyone else, and once removed.
   */
  note: z.string().nullable(),
  /**
   * A note is on the call, whoever reads it (the text may be withheld from them): Compliance edit
   * can remove a note it can't read.
   */
  hasNote: z.boolean(),
  /** The note was removed (NDPA): "Note removed". */
  noteRemoved: z.boolean(),
  promiseOn: isoDate.nullable(),
  loggedBy: z.object({ id, name: z.string() }),
  createdAt: z.iso.datetime(),
})
export type SalesCall = z.infer<typeof salesCall>

/** Remove note: the call stays; its note is erased for good (the buyer asked, or it was wrong). */
export const removeCallNoteInput = z.strictObject({ callId: id })

export const contactHistoryInput = z.strictObject({ subscriptionId: id })

/** A reminder emailed to the buyer about this sale (payments slice 4). */
export const reminderHistoryItem = z.object({
  kind: z.literal('reminder'),
  id,
  subscriptionId: id,
  reminderKind: z.enum(REMINDER_KINDS),
  /** `unknown`: the send never reported back; it is never repeated (decision 0052). */
  status: z.enum(REMINDER_STATUSES),
  /** The Lagos day it went (or was meant to go). */
  sentOn: isoDate,
  /** Who sent a manual reminder; null for automatic ones. */
  sentBy: z.object({ id, name: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
})

/**
 * The sale's *Calls and reminders* card, newest first (up to 10, calls and reminders merged
 * before the limit), a union on `kind`.
 */
export const contactHistoryItem = z.discriminatedUnion('kind', [
  salesCall.extend({ kind: z.literal('call') }),
  reminderHistoryItem,
])
export const contactHistory = z.object({
  items: z.array(contactHistoryItem),
  /**
   * The sale's promise: the newest call's promised date while it is today or later, else null.
   * Any later call (Reached, No answer, Disputes) ends it.
   */
  promiseOn: isoDate.nullable(),
})
export type ContactHistory = z.infer<typeof contactHistory>
