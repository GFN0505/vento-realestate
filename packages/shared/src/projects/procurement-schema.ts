import { z } from 'zod'
import { approvalReason } from '../approvals/outcome'
import { money } from '../common/money'
import { id, isoDate, paginationInput, quantity } from '../common/schemas'
import {
  HIDDEN_CHARACTERS_IN_TEXT_MESSAGE,
  HIDDEN_CHARACTERS_MESSAGE,
  hasHiddenCharacters,
  hasHiddenCharactersInText,
} from '../common/text'
import { PROJECT_PHASES } from './catalog'
import { isAmountTooLarge } from './costs-catalog'
import { grnRow } from './goods-schema'
import { poRow } from './po-row'
import {
  MATERIAL_REQUEST_STATUSES,
  MAX_PO_LINES,
  MAX_REQUEST_LINES,
  PAYMENT_TERMS_MAX,
  PO_APPROVAL_BASES,
  PO_LINE_KINDS,
  PO_LIST_FILTERS,
  PO_WARNINGS,
  PROCUREMENT_REASON_MAX,
  PROCUREMENT_REASON_MIN,
  REQUEST_NOTE_MAX,
  SITE_CONTACT_NAME_MAX,
  SITE_CONTACT_PHONE_MAX,
} from './procurement-catalog'
import { vendorOption } from './vendors-schema'

export { type PoRow, poRow, purchaseOrderStatus } from './po-row'

// Material requests and purchase orders (slice 4 PR 4, plan §5). Inputs are strict and their
// messages are the forms'; money in outputs is 2-dp text and quantities 3-dp text. Goods received
// (PR 6) has its own schema; a PO's detail lists its receipts.

export const materialRequestStatus = z.enum(MATERIAL_REQUEST_STATUSES)
export const poLineKind = z.enum(PO_LINE_KINDS, { message: 'Choose goods or work' })
export const poApprovalBasis = z.enum(PO_APPROVAL_BASES)
export const poWarning = z.enum(PO_WARNINGS)
export const poListFilter = z.enum(PO_LIST_FILTERS)

const noHidden = (v: string) => !hasHiddenCharacters(v)

const line = (min: number, max: number, empty: string) =>
  z
    .string()
    .trim()
    .min(min, { message: empty })
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })

/** Optional one-line text: blank becomes null. */
const optionalLine = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })
    .transform((v) => (v === '' ? null : v))
    .nullish()

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
    .transform((v) => (v === '' ? null : v))
    .nullish()

const reasonText = (example: string) =>
  z
    .string()
    .trim()
    .min(PROCUREMENT_REASON_MIN, { message: `Say why, e.g. ${example}` })
    .max(PROCUREMENT_REASON_MAX, { message: `Use ${PROCUREMENT_REASON_MAX} characters or fewer` })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })

const lineDescription = line(2, 500, 'Describe the item in at least 2 characters')
const lineUnit = line(1, 16, 'Enter a unit, e.g. bag or tonne')
const positiveQuantity = quantity.refine((v) => v !== '0.000', {
  message: 'Enter a quantity above 0',
})
const positiveRate = money.refine((v) => v !== '0.00', { message: 'Enter a rate above 0' })
const expectedVersion = z.number().int().min(1)

// Requests ----------------------------------------------------------------------------------

/** A line from the BoQ (its description and unit are the item's), or typed. */
export const requestLineInput = z.union([
  z.strictObject({ boqItemId: id, quantity: positiveQuantity }),
  z.strictObject({ description: lineDescription, unit: lineUnit, quantity: positiveQuantity }),
])
export type RequestLineInput = z.input<typeof requestLineInput>

export const createRequestInput = z.strictObject({
  projectId: id,
  /** Today or later in Lagos: the server checks (BAD_REQUEST `needed_by_past`). */
  neededBy: isoDate,
  areaId: id.nullish(),
  note: optionalText(REQUEST_NOTE_MAX),
  lines: z
    .array(requestLineInput)
    .min(1, { message: 'Add at least one item' })
    .max(MAX_REQUEST_LINES, { message: `Request up to ${MAX_REQUEST_LINES} items at a time` }),
})
export type CreateRequestInput = z.input<typeof createRequestInput>

export const cancelRequestInput = z.strictObject({
  id,
  reason: reasonText('ordered by phone already'),
})

export const listRequestsInput = paginationInput.extend({
  projectId: id.optional(),
  /** The location filter (decision 0014), intersected with the viewer's companies. */
  entityId: id.optional(),
  status: materialRequestStatus.optional(),
})

// Purchase orders ---------------------------------------------------------------------------

export const poLineInput = z
  .strictObject({
    /** The request line it orders: each goes onto one PO line. */
    requestLineId: id.nullish(),
    /** When set, the phase and unit are the item's. */
    boqItemId: id.nullish(),
    phaseId: id,
    kind: poLineKind.default('goods'),
    description: lineDescription,
    unit: lineUnit,
    quantity: positiveQuantity,
    rate: positiveRate,
    /** Same unit as the line; a BoQ item's own material when the item has one. */
    materialId: id.nullish(),
  })
  .refine((v) => !isAmountTooLarge(v.quantity, v.rate), {
    path: ['rate'],
    message: 'Quantity × rate is too large. Check both.',
  })
export type PoLineInput = z.input<typeof poLineInput>

const poLines = z
  .array(poLineInput)
  .min(1, { message: 'Add at least one line' })
  .max(MAX_PO_LINES, { message: `A PO holds up to ${MAX_PO_LINES} lines. Raise another PO.` })

const poDetails = {
  /** On or after the PO date (today in Lagos); the server checks. */
  deliverBy: isoDate,
  areaId: id.nullish(),
  siteContactName: optionalLine(SITE_CONTACT_NAME_MAX),
  siteContactPhone: optionalLine(SITE_CONTACT_PHONE_MAX),
  paymentTerms: optionalLine(PAYMENT_TERMS_MAX),
}

export const createPoInput = z.strictObject({
  projectId: id,
  vendorId: id,
  ...poDetails,
  lines: poLines,
})
export type CreatePoInput = z.input<typeof createPoInput>

/** A draft not waiting for approval. Fields left out stay; `lines` replaces them all. */
export const updatePoInput = z.strictObject({
  id,
  expectedVersion,
  vendorId: id.optional(),
  deliverBy: isoDate.optional(),
  areaId: poDetails.areaId,
  siteContactName: poDetails.siteContactName,
  siteContactPhone: poDetails.siteContactPhone,
  paymentTerms: poDetails.paymentTerms,
  lines: poLines.optional(),
})
export type UpdatePoInput = z.input<typeof updatePoInput>

/** Issue PO, or Send for approval when a rule applies (`reason` is the approver's Why?). */
export const sendPoInput = z.strictObject({
  id,
  expectedVersion,
  reason: approvalReason.optional(),
})

export const closePoInput = z.strictObject({ id, reason: reasonText('10 torn bags not replaced') })
export const cancelPoInput = z.strictObject({ id, reason: reasonText('vendor out of stock') })

export const listPosInput = paginationInput.extend({
  projectId: id.optional(),
  vendorId: id.optional(),
  entityId: id.optional(),
  status: poListFilter.optional(),
  /** A PO number ("PO-0007" or "7") or the vendor's name. */
  search: z.string().trim().max(120).optional(),
})

/** What to price: a BoQ item (its material and BoQ rate) or a material. */
export const suggestLineInput = z.union([
  z.strictObject({ boqItemId: id }),
  z.strictObject({ materialId: id }),
])

export const suggestPoInput = z.strictObject({
  projectId: id,
  vendorId: id.optional(),
  /** May be empty: a PO of typed lines still needs the VAT rate and the last site contact. */
  lines: z.array(suggestLineInput).max(MAX_PO_LINES),
})

export const pdfLinkInput = z.strictObject({
  id,
  disposition: z.enum(['inline', 'attachment']).default('attachment'),
})

// Outputs -----------------------------------------------------------------------------------

const moneyText = z.string().regex(/^\d{1,12}\.\d{2}$/)
const quantityText = z.string().regex(/^\d{1,11}\.\d{3}$/)
const rateText = z.string().regex(/^\d{1,5}\.\d{4}$/)
const named = z.object({ id, name: z.string() })

export const requestRowLine = z.object({
  id,
  boqItemId: id.nullable(),
  description: z.string(),
  unit: z.string(),
  quantity: quantityText,
  /** The BoQ item's rate; null for a typed line ("Not in the BoQ"). */
  boqRate: moneyText.nullable(),
  /** BoQ quantity − ordered (issued POs) on the item; null for a typed line. */
  quantityLeft: z
    .string()
    .regex(/^-?\d{1,11}\.\d{3}$/)
    .nullable(),
  onPo: z.object({ poId: id, reference: z.string() }).nullable(),
})

export const requestRow = z.object({
  id,
  reference: z.string(),
  project: named,
  status: materialRequestStatus,
  neededBy: isoDate,
  area: named.nullable(),
  note: z.string().nullable(),
  requestedBy: z.object({ name: z.string() }),
  requestedAt: z.iso.datetime(),
  lines: z.array(requestRowLine),
  /** Σ BoQ lines' quantity × BoQ rate. */
  estimate: moneyText,
  /** Typed lines, which the estimate leaves out ("+ 1 line not in the BoQ"). */
  notInBoq: z.number().int().min(0),
  cancelled: z
    .object({ reason: z.string(), by: z.object({ name: z.string() }), at: z.iso.datetime() })
    .nullable(),
  can: z.object({ cancel: z.boolean(), raisePo: z.boolean() }),
})
export type RequestRow = z.infer<typeof requestRow>

export const requestCreated = requestRow.extend({
  /** "Goes to Kunle Ojo to order": the project's manager, when they can raise POs. */
  goesTo: z.array(z.object({ name: z.string() })),
})
export type RequestCreated = z.infer<typeof requestCreated>

export const poLine = z.object({
  id,
  position: z.number().int().min(1),
  kind: poLineKind,
  boqItemId: id.nullable(),
  phase: z.object({ id, phase: z.enum(PROJECT_PHASES) }),
  material: named.nullable(),
  requestLineId: id.nullable(),
  description: z.string(),
  unit: z.string(),
  quantity: quantityText,
  rate: moneyText,
  amount: moneyText,
  boqRate: moneyText.nullable(),
  /** The library rate captured at approval (the scorecard's price measure). */
  libraryRate: moneyText.nullable(),
  /** Accepted on receipts not reversed. */
  acceptedQuantity: quantityText,
  /** Ordered − accepted. */
  leftQuantity: quantityText,
  /** "₦1,200 above BoQ". */
  aboveBoq: moneyText.nullable(),
  notInBoq: z.boolean(),
})
export type PoLine = z.infer<typeof poLine>

export const poDetail = poRow.extend({
  lines: z.array(poLine),
  subtotal: moneyText,
  /** null when the vendor isn't VAT registered. */
  vat: z.object({ rate: rateText, amount: moneyText }).nullable(),
  deliverTo: z.object({
    area: named.nullable(),
    siteContactName: z.string().nullable(),
    siteContactPhone: z.string().nullable(),
  }),
  paymentTerms: z.string().nullable(),
  /** The request its lines came from (the first, when several). */
  request: z.object({ id, reference: z.string() }).nullable(),
  /** Its newest goods-received notes (up to 20), reversed ones included. */
  receipts: z.array(grnRow),
  /** How many it has in all: past 20, the rest are `goods.list({ purchaseOrderId })`. */
  receiptsTotal: z.number().int().min(0),
  approvedBy: z.array(z.object({ name: z.string(), at: z.iso.datetime() })),
  approvalBasis: poApprovalBasis.nullable(),
  approvedAt: z.iso.datetime().nullable(),
  closed: z
    .object({ reason: z.string(), by: z.object({ name: z.string() }), at: z.iso.datetime() })
    .nullable(),
  cancelled: z
    .object({ reason: z.string(), by: z.object({ name: z.string() }), at: z.iso.datetime() })
    .nullable(),
  warnings: z.array(poWarning),
  /**
   * Finance slice 8: what approved bills took from this PO, per line, with their amount (Projects
   * view is enough: totals only). Null when the organization doesn't have vendor bills ("With
   * Finance"); absent until the bills read ships (slice 8 PR 2).
   */
  billed: z
    .object({
      amount: moneyText,
      lines: z.array(z.object({ purchaseOrderLineId: id, quantity: quantityText })),
    })
    .nullable()
    .optional(),
  createdBy: z.object({ name: z.string() }),
  can: z.object({
    edit: z.boolean(),
    send: z.boolean(),
    close: z.boolean(),
    cancel: z.boolean(),
    /** Cancel the waiting approval request: only its sender, as the approvals engine allows. */
    cancelRequest: z.boolean(),
    receive: z.boolean(),
    download: z.boolean(),
  }),
  version: z.number().int().min(1),
})
export type PoDetail = z.infer<typeof poDetail>

export const poSendOutput = z.object({
  po: poDetail,
  outcome: z.enum(['approved', 'waiting']),
  /** "PO-0007 issued" or "Sent to Aisha Bello for approval". */
  notice: z.string(),
})
export type PoSendOutput = z.infer<typeof poSendOutput>

export const rateSuggestion = z.object({
  rate: moneyText,
  source: z.enum(['vendor', 'library', 'boq']),
  rateOn: isoDate.nullable(),
})

export const poSuggestOutput = z.object({
  /** One per asked line, in order; null when nothing prices it. */
  lines: z.array(rateSuggestion.nullable()),
  /**
   * Live vendors who have priced any of these lines' materials: most lines priced first, then
   * the lowest sum of their latest rates (≤ 10). Each carries its registration and scorecard.
   */
  vendors: z.array(vendorOption),
  /** Deliver-to pre-fill: the last one used on the project. */
  lastDeliverTo: z
    .object({ siteContactName: z.string().nullable(), siteContactPhone: z.string().nullable() })
    .nullable(),
  /**
   * The `vat.standard_rate` rule in force today ("7.5000"), as createPo would price it; it
   * applies only when the chosen vendor is VAT registered. null when no rule covers today.
   */
  vatRate: rateText.nullable(),
})
export type PoSuggestOutput = z.infer<typeof poSuggestOutput>

export const pdfLinkOutput = z.object({
  url: z.url(),
  expiresAt: z.iso.datetime(),
  fileName: z.string(),
})
