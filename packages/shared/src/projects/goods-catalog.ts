import { addDays } from './days'
import { unitFor } from './units'

// Goods received and quantities in whole thousandths (slice 4 PR 6, plan §2, §8): the rules and
// words the API, the schema and the receive form share. No zod and no Decimal: the receive form
// is precached for site phones on weak networks and checks with these alone (bundle-check fails
// the form's chunk if either reaches it). Re-exported by procurement-catalog.ts.

export const MAX_DELIVERY_PHOTOS = 10

/**
 * A 3-decimal quantity ("2000", "12.5", "0.125") as whole thousandths (2000000, 12500, 125).
 * numeric(14,3) tops out near 1e14 thousandths, well inside a safe integer, so the receive form
 * does its arithmetic without decimal.js (plan §8: its chunk stays small).
 */
export function toMilli(quantity: string): number {
  const m = /^(-?)(\d*)(?:\.(\d{0,3}))?$/.exec(quantity.trim())
  if (!m) throw new Error(`Not a quantity: ${quantity}`)
  const whole = Number(m[2] || '0') * 1000 + Number((m[3] ?? '').padEnd(3, '0'))
  return m[1] === '-' ? -whole : whole
}

/** Whole thousandths back to 3-decimal text: 12500 → "12.500". */
export function fromMilli(milli: number): string {
  const sign = milli < 0 ? '-' : ''
  const abs = Math.abs(milli)
  return `${sign}${Math.floor(abs / 1000)}.${String(abs % 1000).padStart(3, '0')}`
}

/**
 * What's still to arrive on a PO line: ordered − accepted, never below 0. Quantities are
 * 3-decimal text; the result is too. Integer thousandths, so the phone's chunk needs no Decimal.
 */
export function leftOnLine(quantity: string, accepted: string): string {
  return fromMilli(Math.max(0, toMilli(quantity) - toMilli(accepted)))
}

// Goods received (slice 4 PR 6, plan §2) ------------------------------------------------------

/** Why part of a delivery was turned away; `other` needs a note. */
export const REJECT_REASONS = ['damaged', 'wrong_item', 'short', 'other'] as const
export type RejectReason = (typeof REJECT_REASONS)[number]

export const REJECT_REASON_LABELS: Record<RejectReason, string> = {
  damaged: 'Damaged',
  wrong_item: 'Wrong item',
  short: 'Short',
  other: 'Other',
}

/** A receipt is for the save day or up to this many days before (30 when it waited offline). */
export const GOODS_BACK_DAYS = 7
export const GOODS_QUEUED_BACK_DAYS = 30
/** Signed for by: a name, 2–80 characters. */
export const SIGNED_FOR_MIN = 2
export const SIGNED_FOR_MAX = 80
export const DELIVERY_NOTE_NUMBER_MAX = 40
export const REJECT_NOTE_MAX = 200
/** Open POs the receive form caches for offline use (plan §5 `goodsSetup`). */
export const GOODS_SETUP_POS = 50

/**
 * The receive form's words, shared by the schema and the form, which checks them on the phone
 * without zod (its chunk is precached and must stay small, plan §8). The schema test proves the
 * two agree.
 */
export const GOODS_MESSAGES = {
  photoNeeded: 'Add a photo of the delivery note.',
  tooManyPhotos: `Add up to ${MAX_DELIVERY_PHOTOS} photos of the delivery note.`,
  nothingReceived: 'Enter what was accepted or rejected on at least one line.',
  rejectReason: 'Say why it was rejected.',
  rejectNote: 'Say what was wrong.',
  rejectNoteLong: `Use ${REJECT_NOTE_MAX} characters or fewer`,
  signedFor: 'Enter who signed for the delivery',
  signedForLong: `Use ${SIGNED_FOR_MAX} characters or fewer`,
  deliveryNoteLong: `Use ${DELIVERY_NOTE_NUMBER_MAX} characters or fewer`,
  quantity: 'Enter a quantity like 1200 or 12.5',
  lineTwice: 'Enter each PO line once',
  photoTwice: 'Add each photo once',
  receivedOnFuture: 'Pick today or an earlier day.',
  raiseAnother: 'Raise another PO for the extra.',
  receivedOnFarFromSave: `Pick a day within ${GOODS_BACK_DAYS} days of when the delivery was saved.`,
  receivedOnTooOld: `Pick a day in the last ${GOODS_BACK_DAYS} days.`,
  receivedOnTooOldQueued: `This delivery waited on the phone for over ${GOODS_QUEUED_BACK_DAYS} days. Enter it again with today's date.`,
} as const

/** "GRN-0003": a goods-received note's number, given by the server (offline ones on sync). */
export function grnReference(n: number): string {
  return `GRN-${String(n).padStart(4, '0')}`
}

/**
 * The days a delivery may be received on, from the Lagos day it reached Vento: back 7 days, or
 * 30 when it waited in the outbox, and never before the PO was approved.
 */
export function receivedOnWindow(
  today: string,
  queued: boolean,
  approvedOn: string,
): { from: string; to: string } {
  const back = addDays(today, -(queued ? GOODS_QUEUED_BACK_DAYS : GOODS_BACK_DAYS))
  return { from: back > approvedOn ? back : approvedOn, to: today }
}

/** "1,200" or "12.5": a 3-decimal quantity as people read it, without Decimal. */
function qtyWords(quantity: string): string {
  const [whole = '0', fraction = ''] = fromMilli(toMilli(quantity)).split('.')
  const kept = fraction.replace(/0+$/, '')
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${kept ? `.${kept}` : ''}`
}

/**
 * Over-receipt, naming what's left and the line: "Only 400 bags are left on PO-0007 for Cement
 * 42.5R. Raise another PO for the extra."
 */
export function overReceiptMessage(
  line: { description: string; unit: string },
  left: string,
  reference: string,
): string {
  const verb = toMilli(left) === 1000 ? 'is' : 'are'
  return `Only ${qtyWords(left)} ${unitFor(line.unit, left)} ${verb} left on ${reference} for ${line.description}. ${GOODS_MESSAGES.raiseAnother}`
}
