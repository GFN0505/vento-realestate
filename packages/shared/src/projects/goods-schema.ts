import { z } from 'zod'
import { id, isoDate, paginationInput, quantity } from '../common/schemas'
import {
  HIDDEN_CHARACTERS_IN_TEXT_MESSAGE,
  HIDDEN_CHARACTERS_MESSAGE,
  hasHiddenCharacters,
  hasHiddenCharactersInText,
} from '../common/text'
import { poRow } from './po-row'
import {
  DELIVERY_NOTE_NUMBER_MAX,
  GOODS_MESSAGES as M,
  MAX_DELIVERY_PHOTOS,
  MAX_PO_LINES,
  PO_LINE_KINDS,
  PROCUREMENT_REASON_MAX,
  PROCUREMENT_REASON_MIN,
  REJECT_NOTE_MAX,
  REJECT_REASONS,
  SIGNED_FOR_MAX,
  SIGNED_FOR_MIN,
} from './procurement-catalog'

// Goods received (slice 4 PR 6, plan §5). Saved on the phone, often offline, and sent by the
// outbox (decision 0031): `clientId` makes a retry return the stored receipt, `expectedUserId`
// is who saved it. The schema checks shapes only; the received-on window, what's left on each
// line and the photos are checked by the server against its clock and the stored rows. Messages
// are GOODS_MESSAGES, which the zod-free receive form shows too.

export const rejectReason = z.enum(REJECT_REASONS, { message: M.rejectReason })

const noHidden = (v: string) => !hasHiddenCharacters(v)
/** Quantities arrive normalised to 3 decimals, so zero is exactly "0.000". */
const isZero = (v: string) => v === '0.000'

export const receiveLineInput = z
  .strictObject({
    poLineId: id,
    /** Accepted into stock: uses up what's left on the line. */
    accepted: quantity,
    /** Turned away: doesn't use up what's left, the vendor can redeliver (question 12). */
    rejected: quantity.default('0.000'),
    rejectReason: rejectReason.nullish(),
    rejectNote: z
      .string()
      .trim()
      .max(REJECT_NOTE_MAX, { message: M.rejectNoteLong })
      .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
      .transform((v) => (v === '' ? null : v))
      .nullish(),
  })
  .refine((l) => isZero(l.rejected) || !!l.rejectReason, {
    path: ['rejectReason'],
    message: M.rejectReason,
  })
  .refine((l) => l.rejectReason !== 'other' || isZero(l.rejected) || !!l.rejectNote, {
    path: ['rejectNote'],
    message: M.rejectNote,
  })
export type ReceiveLineInput = z.input<typeof receiveLineInput>

export const deliveryPhotoInput = z
  .strictObject({ fileId: id, thumbFileId: id })
  .refine((p) => p.fileId !== p.thumbFileId, {
    path: ['thumbFileId'],
    message: 'Add the photo’s thumbnail',
  })

const distinct = (values: readonly string[]) => new Set(values).size === values.length

export const receiveGoodsInput = z.strictObject({
  /** Made on the phone (any UUID): a retried sync returns the stored receipt. */
  clientId: z.uuid(),
  /** Who saved it on the phone; anyone else signed in is refused (`other_person`). */
  expectedUserId: id,
  purchaseOrderId: id,
  /** The phone's save day; the server checks it against its own today and the PO's approval. */
  receivedOn: isoDate,
  savedOnDeviceAt: z.iso.datetime(),
  /** It waited in the outbox because the phone was offline. */
  queued: z.boolean(),
  deliveryNoteNumber: z
    .string()
    .trim()
    .max(DELIVERY_NOTE_NUMBER_MAX, { message: M.deliveryNoteLong })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })
    .transform((v) => (v === '' ? null : v))
    .nullish(),
  signedForBy: z
    .string()
    .trim()
    .min(SIGNED_FOR_MIN, { message: M.signedFor })
    .max(SIGNED_FOR_MAX, { message: M.signedForLong })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE }),
  lines: z
    .array(receiveLineInput)
    .min(1, { message: M.nothingReceived })
    .max(MAX_PO_LINES)
    .refine((v) => distinct(v.map((l) => l.poLineId)), { message: M.lineTwice })
    .refine((v) => v.some((l) => !isZero(l.accepted) || !isZero(l.rejected)), {
      message: M.nothingReceived,
    }),
  photos: z
    .array(deliveryPhotoInput)
    .min(1, { message: M.photoNeeded })
    .max(MAX_DELIVERY_PHOTOS, { message: M.tooManyPhotos })
    .refine((v) => distinct(v.flatMap((p) => [p.fileId, p.thumbFileId])), {
      message: M.photoTwice,
    }),
})
export type ReceiveGoodsInput = z.input<typeof receiveGoodsInput>

export const reverseGoodsInput = z.strictObject({
  id,
  reason: z
    .string()
    .trim()
    .min(PROCUREMENT_REASON_MIN, { message: 'Say why, e.g. entered on the wrong PO' })
    .max(PROCUREMENT_REASON_MAX, { message: `Use ${PROCUREMENT_REASON_MAX} characters or fewer` })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE }),
})

export const listGoodsInput = z.strictObject({
  ...paginationInput.shape,
  projectId: id.optional(),
  purchaseOrderId: id.optional(),
  /** The location filter (decision 0014), intersected with the viewer's companies. */
  entityId: id.optional(),
})

// Outputs -----------------------------------------------------------------------------------

const moneyText = z.string().regex(/^\d{1,12}\.\d{2}$/)
const quantityText = z.string().regex(/^\d{1,11}\.\d{3}$/)
const named = z.object({ id, name: z.string() })
const person = z.object({ name: z.string() })

export const grnLine = z.object({
  poLineId: id,
  description: z.string(),
  unit: z.string(),
  kind: z.enum(PO_LINE_KINDS),
  accepted: quantityText,
  rejected: quantityText,
  rejectReason: rejectReason.nullable(),
  rejectNote: z.string().nullable(),
  rate: moneyText,
  /** round(accepted × rate, 2), before VAT. */
  value: moneyText,
})
export type GrnLine = z.infer<typeof grnLine>

/** A goods-received note as lists, the PO page and the receipt sheet show it. */
export const grnRow = z.object({
  id,
  reference: z.string(),
  po: z.object({ id, reference: z.string() }),
  project: named,
  vendor: named,
  receivedOn: isoDate,
  deliveryNoteNumber: z.string().nullable(),
  lines: z.array(grnLine),
  /** Σ lines' value. */
  value: moneyText,
  photos: z.array(z.object({ fileId: id, thumbFileId: id })),
  signedForBy: z.string(),
  recordedBy: person,
  /** "Saved offline · synced 18:02". */
  queued: z.boolean(),
  savedOnDeviceAt: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
  reversed: z.object({ reason: z.string(), by: person, at: z.iso.datetime() }).nullable(),
  can: z.object({ reverse: z.boolean() }),
})
export type GrnRow = z.infer<typeof grnRow>

export const receiveGoodsOutput = z.object({
  receipt: grnRow,
  po: poRow,
  /** The phone sent it before: this is the receipt already stored, nothing new was saved. */
  replayed: z.boolean(),
})
export type ReceiveGoodsOutput = z.infer<typeof receiveGoodsOutput>

export const reverseGoodsOutput = z.object({ receipt: grnRow, po: poRow })
export type ReverseGoodsOutput = z.infer<typeof reverseGoodsOutput>

/** The receive form's offline cache: open POs in scope with what's left on each line. */
export const goodsSetup = z.object({
  openPos: z.array(
    z.object({
      id,
      reference: z.string(),
      project: named,
      vendorName: z.string(),
      deliverBy: isoDate,
      /** The PO's approval day: a receipt can't be dated before it. */
      approvedOn: isoDate,
      lines: z.array(
        z.object({
          id,
          kind: z.enum(PO_LINE_KINDS),
          description: z.string(),
          unit: z.string(),
          quantity: quantityText,
          left: quantityText,
        }),
      ),
    }),
  ),
  /** "Signed for by" pre-fill: the member's name. */
  signedForDefault: z.string(),
})
export type GoodsSetup = z.infer<typeof goodsSetup>

/** The receipt sheet's delivery-note photos, signed through the receipt's project scope. */
export const goodsPhotoLinksInput = z.strictObject({ receiptId: id })
export type GoodsPhotoLinksInput = z.infer<typeof goodsPhotoLinksInput>

export const goodsPhotoLinksOutput = z.object({
  /** In the receipt's photo order; each link lasts 5 minutes. */
  photos: z.array(z.object({ fileId: id, thumbUrl: z.url(), url: z.url() })),
  /** When the links stop working; null when there is nothing to link. */
  expiresAt: z.iso.datetime().nullable(),
})
export type GoodsPhotoLinksOutput = z.infer<typeof goodsPhotoLinksOutput>
