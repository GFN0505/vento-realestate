import { z } from 'zod'
import { currency, id, isoDate } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import { keptOverride, refundQuoteView } from '../payments/refunds-schema'
import {
  END_KINDS,
  END_NOTE_MAX,
  END_NOTE_MIN,
  END_REASONS,
  END_REASONS_BY_KIND,
  type EndKind,
  type EndReason,
} from './catalog'

// Ending a sale (Sales slice 7 plan §4, decision 0051): **Cancel subscription** and **Mark as
// defaulted**. The quote is read first (what was received, the refund, what's in the way, what
// ending does); ending runs at once with nothing received, else through `sales.subscription.end`.

const amount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)

export const endKind = z.enum(END_KINDS, { message: 'Choose how the sale ends' })
export const endReason = z.enum(END_REASONS, { message: 'Choose a reason' })

/** Whether `reason` is one the kind offers (buyer_asked never defaults a sale). */
export function reasonFitsKind(kind: EndKind, reason: EndReason): boolean {
  return END_REASONS_BY_KIND[kind].includes(reason)
}

/** What's in the way of ending, in the order checked; the first one is the one shown. */
export const END_BLOCKERS = [
  'not_endable',
  'fully_paid',
  'not_overdue',
  'cash_held',
  'reversal_waiting',
  'end_waiting',
  /** Sales slice 8: a new schedule waits for approval on the sale. */
  'reschedule_waiting',
] as const
export type EndBlockerReason = (typeof END_BLOCKERS)[number]

export const endBlocker = z.object({
  reason: z.enum(END_BLOCKERS),
  message: z.string(),
  /** The receipt to open (held cash, a waiting reversal); null otherwise. */
  receiptId: id.nullable(),
  /** The waiting request to open (a reversal, an ending or a reschedule); null otherwise. */
  requestId: id.nullable(),
})
export type EndBlocker = z.infer<typeof endBlocker>

export const endQuoteInput = z.strictObject({
  subscriptionId: id,
  kind: endKind,
  /** Takes effect on (Lagos); today when left out. */
  effectiveOn: isoDate.optional(),
})

export const endQuote = z.object({
  kind: endKind,
  /** The version to send back with **end** (CONFLICT `stale` when it moved). */
  version: z.number().int().min(1),
  /** Counted receipts in the plan's currency (openings and credit included). */
  received: amount,
  currency,
  /** Each receipt at its own rate: the approval amount. */
  receivedNgn: amount,
  /** Counted receipts: "Received ₦42,600,000.00 (8 payments)". */
  receiptCount: z.number().int().min(0),
  /** Null with nothing received (no refund). */
  quote: refundQuoteView.nullable(),
  can: z.object({
    /** Nothing received, no blockers, and Sales edit: ends at once after a confirm. */
    atOnce: z.boolean(),
    /** Money received, no blockers, and Sales edit: **Send for approval**. */
    needsApproval: z.boolean(),
  }),
  blockers: z.array(endBlocker),
  unit: z.object({
    number: z.string(),
    /** Today's list price on the current list, for "C-09 becomes available at …"; null when none. */
    listPriceNow: amount.nullable(),
  }),
  /** The sheet's *What happens* lines, in order. */
  effects: z.array(z.string()),
})
export type EndQuote = z.infer<typeof endQuote>

const endNote = z
  .string()
  .trim()
  .min(END_NOTE_MIN, { message: 'Say why, in a few words' })
  .max(END_NOTE_MAX, { message: `Keep it under ${END_NOTE_MAX} characters` })
  .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })

export const endSubscriptionInput = z
  .strictObject({
    subscriptionId: id,
    expectedVersion: z.number().int().min(1),
    kind: endKind,
    reason: endReason,
    /** The **Why?**: kept on the ending and shown to approvers. */
    note: endNote,
    effectiveOn: isoDate,
    /**
     * What the sheet showed as received. A payment landing while it was open is CONFLICT
     * `money_received`, so nothing ends at once, or is sent for approval, on a figure nobody saw.
     */
    expectedReceived: amount,
    /** **Change deduction**: kept instead of the terms' share, with why. */
    keptOverride: keptOverride.nullish(),
  })
  .superRefine((v, ctx) => {
    if (!reasonFitsKind(v.kind, v.reason)) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Choose a reason for this ending' })
    }
  })
export type EndSubscriptionInput = z.output<typeof endSubscriptionInput>

/** An ended sale's record: "Ended by Grace Umeh · approved by Aisha Bello, Olumide Bankole". */
export const subscriptionEnding = z.object({
  kind: endKind,
  reason: endReason,
  note: z.string(),
  endedOn: isoDate,
  endedAt: z.iso.datetime(),
  byName: z.string(),
  /** In step order; empty when it ran at once (nothing received). */
  approvers: z.array(z.string()),
})
export type SubscriptionEnding = z.infer<typeof subscriptionEnding>

/** An ending waiting for approval ("Default waiting for approval by Finance"). */
export const pendingEnd = z.object({
  requestId: id,
  kind: endKind,
  waitingFor: z.string(),
  /** The viewer asked for it, so **Cancel request** shows. */
  isOwn: z.boolean(),
  /** When it was asked for ("Asked 18 Dec 2026"), so the banner needs no approvals read. */
  requestedAt: z.iso.datetime(),
})
export type PendingEnd = z.infer<typeof pendingEnd>
