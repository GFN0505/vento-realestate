import {
  DELIVERY_NOTE_NUMBER_MAX,
  fromMilli,
  GOODS_MESSAGES,
  type GoodsSetup,
  HIDDEN_CHARACTERS_IN_TEXT_MESSAGE,
  HIDDEN_CHARACTERS_MESSAGE,
  hasHiddenCharacters,
  hasHiddenCharactersInText,
  MAX_DELIVERY_PHOTOS,
  overReceiptMessage,
  REJECT_NOTE_MAX,
  type RejectReason,
  SIGNED_FOR_MAX,
  SIGNED_FOR_MIN,
  toMilli,
  unitFor,
} from '@vento/shared'
import type { GoodsPayload } from '../site-diary/outbox/types'
import { parseMilli, percentToMilli, plainQuantity, quantityWords } from './goods-quantity'

/*
 * What Receive goods holds while typing, and the request it becomes (slice 4, plan §9). Checked
 * on the phone with the shared words (GOODS_MESSAGES) and quantities in whole thousandths, never
 * zod or decimal.js: this form is precached and opened on weak networks (plan §8). The server
 * checks the same with the receive schema, and what's left against the stored PO.
 */

export type SetupPo = GoodsSetup['openPos'][number]
export type SetupLine = SetupPo['lines'][number]

export type LineValues = {
  poLineId: string
  /** As typed: "1200", "1,200" or "12.5". */
  accepted: string
  /** Work lines: typed as a share of the ordered quantity instead. */
  mode: 'quantity' | 'percent'
  /** As typed, when `mode` is percent: "40" or "12.5". */
  percent: string
  rejected: string
  rejectReason: RejectReason | ''
  rejectNote: string
}

export type GoodsValues = { lines: LineValues[]; deliveryNoteNumber: string; signedForBy: string }

/** A field's problem, by its path: `lines.0.accepted`, `photos`, `signedForBy`, `form`. */
export type GoodsProblems = Record<string, string>

/** What's left to arrive on a line: the server's left, less what waits on this phone for it. */
export function leftMilli(line: SetupLine, queued: ReadonlyMap<string, number>): number {
  return Math.max(0, toMilli(line.left) - (queued.get(line.id) ?? 0))
}

/** The line's accepted quantity, from the quantity typed or the percent. */
export function acceptedMilli(values: LineValues, line: SetupLine): number | null {
  return values.mode === 'percent'
    ? percentToMilli(line.quantity, values.percent)
    : parseMilli(values.accepted)
}

/** Every line pre-filled with what's left (Accepted), nothing rejected. */
export function newGoodsValues(
  po: SetupPo,
  signedForBy: string,
  queued: ReadonlyMap<string, number> = new Map(),
): GoodsValues {
  return {
    lines: po.lines.map((line) => ({
      poLineId: line.id,
      accepted: plainQuantity(leftMilli(line, queued)),
      mode: 'quantity',
      percent: '',
      rejected: '0',
      rejectReason: '',
      rejectNote: '',
    })),
    deliveryNoteNumber: '',
    signedForBy,
  }
}

/** Edit and send again: the refused delivery's values, on the PO as it stands now. */
export function valuesFromPayload(po: SetupPo, payload: GoodsPayload): GoodsValues {
  const sent = new Map(payload.lines.map((l) => [l.poLineId, l]))
  return {
    lines: po.lines.map((line) => {
      const was = sent.get(line.id)
      return {
        poLineId: line.id,
        accepted: plainQuantity(toMilli(was?.accepted ?? '0')),
        mode: 'quantity',
        percent: '',
        rejected: plainQuantity(toMilli(was?.rejected ?? '0')),
        rejectReason: was?.rejectReason ?? '',
        rejectNote: was?.rejectNote ?? '',
      }
    }),
    deliveryNoteNumber: payload.deliveryNoteNumber ?? '',
    signedForBy: payload.signedForBy,
  }
}

function textProblem(text: string, min: number, max: number, short: string, long: string) {
  const t = text.trim()
  if (t.length < min) return short
  if (t.length > max) return long
  return null
}

/**
 * The receive schema's rules and words, checked on the phone, plus what's left on each line
 * (the server refuses more with the same words). goods-values.test.ts proves the words agree.
 */
export function goodsProblems(
  values: GoodsValues,
  po: SetupPo,
  queued: ReadonlyMap<string, number>,
  photoCount: number,
  short = false,
): GoodsProblems {
  const out: GoodsProblems = {}
  let anything = false
  po.lines.forEach((line, i) => {
    const v = values.lines[i]
    if (!v) return
    const accepted = acceptedMilli(v, line)
    const rejected = parseMilli(v.rejected)
    const at = `lines.${i}`
    if (accepted === null) out[`${at}.accepted`] = GOODS_MESSAGES.quantity
    else if (accepted > leftMilli(line, queued)) {
      const left = fromMilli(leftMilli(line, queued))
      out[`${at}.accepted`] = short
        ? `Only ${quantityWords(toMilli(left))} ${unitFor(line.unit, left)} left`
        : overReceiptMessage(line, left, po.reference)
    }
    if (rejected === null) out[`${at}.rejected`] = GOODS_MESSAGES.quantity
    if ((accepted ?? 0) > 0 || (rejected ?? 0) > 0) anything = true
    if (!rejected) return
    if (!v.rejectReason) out[`${at}.rejectReason`] = GOODS_MESSAGES.rejectReason
    const note = v.rejectNote.trim()
    if (v.rejectReason === 'other' && !note) out[`${at}.rejectNote`] = GOODS_MESSAGES.rejectNote
    else if (note.length > REJECT_NOTE_MAX) out[`${at}.rejectNote`] = GOODS_MESSAGES.rejectNoteLong
    else if (hasHiddenCharactersInText(note)) {
      out[`${at}.rejectNote`] = HIDDEN_CHARACTERS_IN_TEXT_MESSAGE
    }
  })
  if (!anything) out.form = GOODS_MESSAGES.nothingReceived
  const note = values.deliveryNoteNumber.trim()
  if (note.length > DELIVERY_NOTE_NUMBER_MAX) {
    out.deliveryNoteNumber = GOODS_MESSAGES.deliveryNoteLong
  } else if (hasHiddenCharacters(note)) out.deliveryNoteNumber = HIDDEN_CHARACTERS_MESSAGE
  const signed = textProblem(
    values.signedForBy,
    SIGNED_FOR_MIN,
    SIGNED_FOR_MAX,
    GOODS_MESSAGES.signedFor,
    GOODS_MESSAGES.signedForLong,
  )
  if (signed) out.signedForBy = signed
  else if (hasHiddenCharacters(values.signedForBy.trim())) {
    out.signedForBy = HIDDEN_CHARACTERS_MESSAGE
  }
  if (photoCount === 0) out.photos = GOODS_MESSAGES.photoNeeded
  else if (photoCount > MAX_DELIVERY_PHOTOS) out.photos = GOODS_MESSAGES.tooManyPhotos
  return out
}

/** The request the outbox keeps: lines with something on them, quantities to 3 decimals. */
export function goodsPayload(values: GoodsValues, po: SetupPo, receivedOn: string): GoodsPayload {
  const lines: GoodsPayload['lines'] = []
  po.lines.forEach((line, i) => {
    const v = values.lines[i]
    if (!v) return
    const accepted = acceptedMilli(v, line) ?? 0
    const rejected = parseMilli(v.rejected) ?? 0
    if (accepted === 0 && rejected === 0) return
    const reason = rejected > 0 && v.rejectReason ? v.rejectReason : null
    lines.push({
      poLineId: line.id,
      accepted: fromMilli(accepted),
      rejected: fromMilli(rejected),
      rejectReason: reason,
      rejectNote: reason === 'other' ? v.rejectNote.trim() || null : null,
    })
  })
  const note = values.deliveryNoteNumber.trim()
  return {
    purchaseOrderId: po.id,
    receivedOn,
    deliveryNoteNumber: note === '' ? null : note,
    signedForBy: values.signedForBy.trim(),
    lines,
  }
}
