import { z } from 'zod'
import { Decimal } from '../common/decimal'
import { money } from '../common/money'
import { nigerianState } from '../common/nigeria'
import { id, isoDate, paginationInput, quantity } from '../common/schemas'
import {
  HIDDEN_CHARACTERS_IN_TEXT_MESSAGE,
  HIDDEN_CHARACTERS_MESSAGE,
  hasHiddenCharacters,
  hasHiddenCharactersInText,
} from '../common/text'
import { CONTACT_KINDS, CONTACT_ROLES } from '../contacts/catalog'
import { vatOnCosts } from '../ledger/books'
import { CAME_BACK_KINDS } from '../ledger/manual'
import { booksViewState } from '../ledger/views'
import { PROJECT_PHASES } from '../projects/catalog'
import {
  PO_LINE_KINDS,
  PURCHASE_ORDER_STATUSES,
  VENDOR_TRADES,
} from '../projects/procurement-catalog'
import { billPayment } from './bill-payment-schema'
import { DECLARED_ON_REQUIRED_MESSAGE } from './bill-payment-words'
import {
  BILL_BEFORE_INVOICE_MESSAGE,
  DUE_BEFORE_INVOICE_MESSAGE,
  PO_NEEDED_MESSAGE,
} from './bills-words'
import {
  BILL_LINE_DESCRIPTION_MAX,
  BILL_LINE_DESCRIPTION_MIN,
  BILL_LINE_KINDS,
  BILL_NOTE_MAX,
  BILL_STATUSES,
  BILL_VOID_REASON_MAX,
  BILL_VOID_REASON_MIN,
  INVOICE_NUMBER_MAX,
  MAX_BILL_LINES,
  NO_VAT_REASON_MAX,
  NO_VAT_REASON_MIN,
  PROJECT_COST_ROLES,
  VENDOR_TAX_ID_FORMS,
  WHT_CATEGORIES,
} from './catalog'

// Vendor bills' schemas (Finance slice 8 plan §4). Inputs are strict and their messages are the
// form's; money in outputs is 2-dp text and quantities 3-dp text. The same input drives New bill
// and the server, which re-checks everything against the database (0108 backs it up).

export const billStatus = z.enum(BILL_STATUSES)
export const billLineKind = z.enum(BILL_LINE_KINDS)
export const whtCategory = z.enum(WHT_CATEGORIES, { message: 'Pick the WHT category' })
export const projectCostRole = z.enum(PROJECT_COST_ROLES, { message: 'Pick what this cost is' })
/** Rule 7: the rule's rate on the bill date, or none. Nothing else can be typed. */
export const billVat = z.enum(['standard', 'none'])
export type BillVat = z.infer<typeof billVat>
export const vendorTaxIdForm = z.enum(VENDOR_TAX_ID_FORMS)
export const taxIdShownForm = z.enum([...VENDOR_TAX_ID_FORMS, 'company_tin'])

const moneyText = z.string().regex(/^-?\d{1,18}\.\d{2}$/)
const quantityText = z.string().regex(/^\d{1,11}\.\d{3}$/)
const rateText = z.string()
const at = z.iso.datetime()
const count = z.number().int().min(0)
const version = z.number().int().min(1)

const positiveQuantity = quantity.refine((v) => new Decimal(v).gt(0), {
  message: 'Enter a quantity above 0',
})
const positiveMoney = money.refine((v) => new Decimal(v).gt(0), {
  message: 'Enter an amount above 0',
})

const oneLine = (min: number, max: number, empty: string) =>
  z
    .string()
    .trim()
    .min(min, { message: empty })
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine((v) => !hasHiddenCharacters(v), { message: HIDDEN_CHARACTERS_MESSAGE })

const description = oneLine(
  BILL_LINE_DESCRIPTION_MIN,
  BILL_LINE_DESCRIPTION_MAX,
  'Say what this line is for',
)
const noVatReason = oneLine(
  NO_VAT_REASON_MIN,
  NO_VAT_REASON_MAX,
  `Say why in at least ${NO_VAT_REASON_MIN} characters`,
).optional()

/** A reason only with No VAT: the approver reads it (rule 7). */
const reasonOnlyWithoutVat = (l: { vat: BillVat; noVatReason?: string | undefined }) =>
  l.vat === 'none' || l.noVatReason === undefined

const vatReasonIssue = {
  path: ['noVatReason'],
  message: 'Leave the reason out when VAT is charged.',
}

export const billLineInput = z.discriminatedUnion('kind', [
  z
    .strictObject({
      kind: z.literal('po'),
      purchaseOrderLineId: id,
      quantity: positiveQuantity,
      rate: positiveMoney,
      vat: billVat,
      noVatReason,
      whtCategory,
    })
    .refine(reasonOnlyWithoutVat, vatReasonIssue),
  z
    .strictObject({
      kind: z.literal('project'),
      projectId: id,
      phaseId: id,
      costRole: projectCostRole,
      description,
      amount: positiveMoney,
      vat: billVat,
      noVatReason,
      whtCategory,
    })
    .refine(reasonOnlyWithoutVat, vatReasonIssue),
  z
    .strictObject({
      kind: z.literal('account'),
      accountId: id,
      projectId: id.optional(),
      description,
      amount: positiveMoney,
      vat: billVat,
      noVatReason,
      whtCategory,
    })
    .refine(reasonOnlyWithoutVat, vatReasonIssue),
  /** Decision 0080: clears 2110 Accrued expenses with the vendor; never VAT. */
  z.strictObject({
    kind: z.literal('old_books'),
    /** Optional: without one the line reads OLD_BOOKS_MEMO, "Unpaid at the start". */
    description: description.optional(),
    amount: positiveMoney,
    whtCategory,
  }),
])
export type BillLineInput = z.infer<typeof billLineInput>

const billFields = {
  vendorId: id,
  purchaseOrderId: id.nullable(),
  invoiceNumber: oneLine(1, INVOICE_NUMBER_MAX, "Enter the vendor's invoice number"),
  invoiceDate: isoDate,
  billDate: isoDate,
  dueDate: isoDate,
  invoiceTotal: positiveMoney,
  invoiceFileId: id.nullable(),
  note: z
    .string()
    .trim()
    .max(BILL_NOTE_MAX, { message: `Use ${BILL_NOTE_MAX} characters or fewer` })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
    .optional(),
  lines: z
    .array(billLineInput)
    .min(1, { message: 'Add at least one line' })
    .max(MAX_BILL_LINES, { message: `A bill has up to ${MAX_BILL_LINES} lines` }),
}

type BillShape = {
  purchaseOrderId: string | null
  invoiceDate: string
  billDate: string
  dueDate: string
  lines: readonly { kind: string }[]
}

/** Dates in order (0080) and PO lines only with a PO. */
function checkBill(v: BillShape, ctx: z.RefinementCtx) {
  if (v.billDate < v.invoiceDate) {
    ctx.addIssue({ code: 'custom', path: ['billDate'], message: BILL_BEFORE_INVOICE_MESSAGE })
  }
  if (v.dueDate < v.invoiceDate) {
    ctx.addIssue({ code: 'custom', path: ['dueDate'], message: DUE_BEFORE_INVOICE_MESSAGE })
  }
  if (v.purchaseOrderId === null && v.lines.some((l) => l.kind === 'po')) {
    ctx.addIssue({ code: 'custom', path: ['purchaseOrderId'], message: PO_NEEDED_MESSAGE })
  }
}

export const billInput = z.strictObject({ entityId: id, ...billFields }).superRefine(checkBill)
export type BillInput = z.input<typeof billInput>

export const updateBillInput = z.strictObject({ id, version, ...billFields }).superRefine(checkBill)
export type UpdateBillInput = z.input<typeof updateBillInput>

export const billById = z.strictObject({ id })

export const BILL_CHIPS = ['to_pay', 'waiting', 'drafts', 'paid', 'all'] as const
export type BillChip = (typeof BILL_CHIPS)[number]

export const listBillsInput = paginationInput.extend({
  /** The location switcher, intersected with the member's companies (decision 0014). */
  entityId: id.optional(),
  chip: z.enum(BILL_CHIPS).default('to_pay'),
  vendorId: id.optional(),
  projectId: id.optional(),
  /** A bill or invoice number. */
  search: z.string().trim().max(INVOICE_NUMBER_MAX).optional(),
})
export type ListBillsInput = z.input<typeof listBillsInput>

export const billRow = z.object({
  id,
  number: z.string(),
  entityId: id,
  companyName: z.string(),
  vendor: z.object({ id, name: z.string() }),
  invoiceNumber: z.string(),
  invoiceDate: isoDate,
  billDate: isoDate,
  dueDate: isoDate,
  /** "Due 9 Jan 2027", "Due today", "12 days overdue" (Lagos today). */
  dueWords: z.string(),
  overdue: z.boolean(),
  total: moneyText,
  status: billStatus,
  /** "PO-0007", or null for a bill without one. */
  purchaseOrder: z.string().nullable(),
  /** While waiting: the current step's roles ("Finance or Owner"). */
  waitingFor: z.string().nullable(),
  /** An approved bill whose void waits for approval (decision 0082): "Void waiting" on Bills. */
  voidWaiting: z.boolean(),
  /** Total less live payments (slice 9): shown under the total while part paid. */
  outstanding: moneyText,
})
export type BillRow = z.infer<typeof billRow>

export const billList = z.object({
  items: z.array(billRow),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: count,
})
export type BillList = z.infer<typeof billList>

/** What New bill and the bill page show about the vendor's tax (plan §7). */
export const vendorTaxSummary = z.object({
  id,
  name: z.string(),
  kind: z.enum(CONTACT_KINDS),
  roles: z.array(z.enum(CONTACT_ROLES)),
  trades: z.array(z.enum(VENDOR_TRADES)),
  archived: z.boolean(),
  vatRegistered: z.boolean(),
  resident: z.boolean(),
  state: nigerianState.nullable(),
  smallBusiness: z.boolean(),
  /** A company's TIN (its last 4, from the contact), or a person's sealed NIN or Tax ID. */
  taxId: z.object({ form: taxIdShownForm, last4: z.string() }).nullable(),
})
export type VendorTaxSummary = z.infer<typeof vendorTaxSummary>

const phaseRef = z.object({ id, phase: z.enum(PROJECT_PHASES) })

/** One goods-received line a PO line can take from, oldest first. */
export const unbilledDelivery = z.object({
  goodsReceiptLineId: id,
  goodsReceiptId: id,
  reference: z.string(),
  receivedOn: isoDate,
  accepted: quantityText,
  /** Accepted less what non-void bills (other than the one being edited) take. */
  available: quantityText,
})
export type UnbilledDelivery = z.infer<typeof unbilledDelivery>

export const unbilledLine = z.object({
  purchaseOrderLineId: id,
  position: z.number().int().min(1),
  kind: z.enum(PO_LINE_KINDS),
  description: z.string(),
  unit: z.string(),
  phase: phaseRef,
  rate: moneyText,
  ordered: quantityText,
  /** Accepted on live deliveries. */
  received: quantityText,
  /** Taken by approved (or later) bills. */
  billed: quantityText,
  /** Taken by draft and waiting bills (Q5). */
  held: quantityText,
  /** received − billed − held. */
  available: quantityText,
  deliveries: z.array(unbilledDelivery).max(200),
})
export type UnbilledLine = z.infer<typeof unbilledLine>

export const unbilledInput = z.strictObject({ purchaseOrderId: id, excludeBillId: id.optional() })
export type UnbilledInput = z.input<typeof unbilledInput>

export const unbilled = z.object({
  purchaseOrder: z.object({
    id,
    reference: z.string(),
    status: z.enum(PURCHASE_ORDER_STATUSES),
    entityId: id,
    vendorId: id,
    project: z.object({ id, name: z.string() }),
  }),
  lines: z.array(unbilledLine).max(MAX_BILL_LINES),
  /** The VAT rate the PO was raised with, or null (vendor not VAT registered then). */
  vatOnPoRate: rateText.nullable(),
})
export type Unbilled = z.infer<typeof unbilled>

/** A vendor's PO in the company with something received and not billed (New bill's step 2). */
export const billablePo = z.object({
  id,
  reference: z.string(),
  projectName: z.string(),
  /** Σ available across lines, and Σ received: "800 of 2,000 bags not billed" for one unit. */
  available: quantityText,
  received: quantityText,
  /** The unit when every line shares one, else null. */
  unit: z.string().nullable(),
})
export type BillablePo = z.infer<typeof billablePo>

const vatRuleRef = z.object({
  /** "7.5000". */
  rate: rateText,
  source: z.string(),
  /** False until an accountant checked it against the gazetted text. */
  verified: z.boolean(),
})

export const billDraftInput = z
  .strictObject({
    entityId: id.optional(),
    vendorId: id.optional(),
    purchaseOrderId: id.optional(),
    /** The bill date as typed: `vatRule` is the rule on it (today when left out). */
    billDate: isoDate.optional(),
    /**
     * The draft being edited: its own old-books lines are left out of what `oldBooksBalance`
     * takes off, so the form can offer them again (ignored unless a draft of this company).
     */
    billId: id.optional(),
  })
  .refine((v) => v.entityId !== undefined || v.purchaseOrderId !== undefined, {
    path: ['entityId'],
    message: 'Pick the company',
  })
export type BillDraftInput = z.input<typeof billDraftInput>

/** New bill's one read (plan §4 `billDraft`). */
export const billDraft = z.object({
  entityId: id,
  companyName: z.string(),
  books: booksViewState,
  ledgerStartOn: isoDate.nullable(),
  lockedThrough: isoDate.nullable(),
  /** The first day a bill can be booked on, from today (after the start and any locked month). */
  firstOpenDay: isoDate.nullable(),
  vendor: vendorTaxSummary.nullable(),
  /** The vendor's approved POs in the company with something unbilled (empty without a vendor). */
  purchaseOrders: z.array(billablePo).max(50),
  purchaseOrder: unbilled.nullable(),
  /** The VAT rule on the input's bill date (today without one), when the vendor is VAT registered. */
  vatRule: vatRuleRef.nullable(),
  /** Today (Lagos) and today + 30 days: the form's starting dates. */
  billDate: isoDate,
  dueDate: isoDate,
  /**
   * What is left to bill from the old books in the company (0080): 2110's balance over every
   * contact, less what draft and waiting old-books lines hold. Invoice from the old books is
   * offered when > 0. With `billId`, that draft's own lines are left out first, then the floor
   * at 0 applies.
   */
  oldBooksBalance: moneyText.nullable(),
})
export type BillDraft = z.infer<typeof billDraft>

export const billLineTake = z.object({
  goodsReceiptLineId: id,
  reference: z.string(),
  receivedOn: isoDate,
  quantity: quantityText,
  /** Set on approval (0079). */
  clearedNgn: moneyText.nullable(),
})

export const billLine = z.object({
  id,
  position: z.number().int().min(1),
  kind: billLineKind,
  description: z.string(),
  unit: z.string().nullable(),
  quantity: quantityText.nullable(),
  rate: moneyText.nullable(),
  poRate: moneyText.nullable(),
  /** A PO line billed at another rate than the PO's: amber words beside it. */
  rateDiffers: z.string().nullable(),
  purchaseOrderLineId: id.nullable(),
  project: z.object({ id, name: z.string() }).nullable(),
  phase: phaseRef.nullable(),
  costRole: projectCostRole.nullable(),
  account: z.object({ id, code: z.string(), name: z.string() }).nullable(),
  amount: moneyText,
  vat: billVat,
  vatAmount: moneyText,
  noVatReason: z.string().nullable(),
  whtCategory,
  clearedNgn: moneyText.nullable(),
  takes: z.array(billLineTake).max(200),
})
export type BillLine = z.infer<typeof billLine>

export const billTotalsOut = z.object({
  subtotal: moneyText,
  vat: moneyText,
  rounding: moneyText,
  total: moneyText,
  invoiceTotal: moneyText,
})

export const poMatch = z.object({
  purchaseOrder: z.object({ id, reference: z.string() }),
  lines: z
    .array(
      z.object({
        purchaseOrderLineId: id,
        description: z.string(),
        unit: z.string(),
        ordered: quantityText,
        received: quantityText,
        /** On approved (or later) bills other than this one. */
        billedBefore: quantityText,
        /** On other draft and waiting bills. */
        heldByOthers: quantityText,
        thisBill: quantityText,
        poRate: moneyText,
        billRate: moneyText,
        deliveries: z
          .array(z.object({ reference: z.string(), receivedOn: isoDate, quantity: quantityText }))
          .max(50),
        result: z.enum(['matches', 'rate_differs', 'over_unbilled']),
      }),
    )
    .max(MAX_BILL_LINES),
})
export type PoMatch = z.infer<typeof poMatch>

/** Shown, never stored (plan §2): today's rule per line, doubled without a TIN. */
export const whtPreview = z.object({
  asOf: isoDate,
  lines: z.array(
    z.object({
      position: z.number().int().min(1),
      category: whtCategory,
      rate: rateText.nullable(),
      doubled: z.boolean(),
      amount: moneyText.nullable(),
      /** No rule for the category and residency today: never 0%. */
      missing: z.boolean(),
    }),
  ),
  total: moneyText,
  /** False while any rule used isn't confirmed by an accountant. */
  verified: z.boolean(),
  /** "Worked out again on the payment date." */
  note: z.string(),
  /**
   * Slice 9 (decision 0083): the payment engine's notes for paying all that is left today (no
   * TIN, a declared small supplier, a small paying company, crossing its limit), joined; null
   * with none. The preview is the same engine as `bills.payPreview`.
   */
  smallBusinessNote: z.string().nullable(),
})
export type WhtPreview = z.infer<typeof whtPreview>

export const BILL_EVENT_KINDS = [
  'created',
  'updated',
  'sent',
  'sent_back',
  'approved',
  'void_asked',
  'void_ended',
  'voided',
  // Slice 9: a payment recorded on the bill (`finance.bill_payment.recorded`).
  'payment_recorded',
  // Slice 9 PR 3 (decision 0084): a payment's reversal asked, approved (posted) or ended unapproved.
  'payment_reversal_asked',
  'payment_reversed',
  'payment_reversal_ended',
] as const
/** How a void request ended without a void (decision 0082), for its History line. */
export const BILL_VOID_ENDINGS = ['rejected', 'cancelled', 'expired'] as const
export const billEvent = z.object({
  kind: z.enum(BILL_EVENT_KINDS),
  by: z.string(),
  at,
  note: z.string().nullable(),
  /**
   * On `void_ended` and `payment_reversal_ended` only: rejected, cancelled (by its asker, or as
   * they left) or expired.
   */
  ended: z.enum(BILL_VOID_ENDINGS).nullish(),
  /** On `payment_recorded` and the three reversal kinds: the amount the payment settled. */
  amount: moneyText.nullish(),
})
export type BillEvent = z.infer<typeof billEvent>

export const bill = billRow.extend({
  version,
  note: z.string().nullable(),
  lines: z.array(billLine).max(MAX_BILL_LINES),
  totals: billTotalsOut,
  vatRule: vatRuleRef.nullable(),
  /** Copied from Books settings when it is approved (Q7); null before. */
  vatOnCosts: vatOnCosts.nullable(),
  match: poMatch.nullable(),
  /** The PO's VAT on this bill's PO quantities at the PO rate, when the bill's differs. */
  vatOnPo: moneyText.nullable(),
  /** Today's WHT per line (shown, never stored); null on a void bill. */
  whtPreview: whtPreview.nullable(),
  vendorTax: vendorTaxSummary,
  invoiceFile: z
    .object({ id, name: z.string(), contentType: z.string(), sizeBytes: count })
    .nullable(),
  entry: z.object({ id, number: z.string() }).nullable(),
  voidEntry: z.object({ id, number: z.string() }).nullable(),
  /** `askedBy`: who asked, when an approved bill's void went for approval (decision 0082). */
  voided: z
    .object({ by: z.string(), at, reason: z.string(), askedBy: z.string().nullable() })
    .nullable(),
  createdBy: z.string(),
  history: z.array(billEvent).max(50),
  /** The request it waits on, while waiting. */
  waiting: z.object({ requestId: id }).nullable(),
  /** An approved bill's void waiting for approval (decision 0082): who asked, why, who decides. */
  voidWaiting: z
    .object({
      requestId: id,
      by: z.string(),
      reason: z.string(),
      waitingFor: z.string().nullable(),
    })
    .nullable(),
  /**
   * On an approved bill with no void waiting: the last void request, when it was rejected or
   * expired (a cancelled one says nothing). `stale` carries the reason it couldn't run.
   */
  voidEnded: z
    .object({
      kind: z.enum(['rejected', 'expired', 'stale']),
      by: z.string().nullable(),
      note: z.string().nullable(),
    })
    .nullable(),
  /** The last request that ended without approving it, on a draft. */
  cameBack: z
    .object({
      kind: z.enum(CAME_BACK_KINDS),
      by: z.string().nullable(),
      note: z.string().nullable(),
    })
    .nullable(),
  /** Slice 9: Σ settled on live payments, what is left, and each payment with its WHT. */
  paid: moneyText,
  outstanding: moneyText,
  payments: z.array(billPayment).max(100),
  can: z.object({
    edit: z.boolean(),
    send: z.boolean(),
    void: z.boolean(),
    pay: z.boolean(),
    reversePayment: z.boolean(),
  }),
})
export type Bill = z.infer<typeof bill>

/** `bills.pay`: "BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS". */
export const payBillOutput = z.object({ bill, paymentId: id, notice: z.string() })
export type PayBillOutput = z.infer<typeof payBillOutput>

/** A reversal asked for (decision 0084): the bill as it now reads and "Sent to … for approval". */
export const reverseBillPaymentResult = z.object({ bill, notice: z.string() })
export type ReverseBillPaymentResult = z.infer<typeof reverseBillPaymentResult>

export const sendBillInput = z.strictObject({
  id,
  version,
  reason: z.string().trim().max(300).optional(),
})
export type SendBillInput = z.input<typeof sendBillInput>

export const sendBillResult = z.object({ bill, notice: z.string() })

/** A void done, or (an approved bill, decision 0082) asked for: "Sent to Aisha Bello for approval". */
export const voidBillResult = z.object({ bill, notice: z.string() })

/** A 5-minute download of the bill's invoice (always an attachment: a file from outside). */
export const billInvoiceLink = z.object({
  url: z.string(),
  expiresAt: z.iso.datetime(),
  fileName: z.string(),
})
export type BillInvoiceLink = z.infer<typeof billInvoiceLink>

export const voidBillInput = z.strictObject({
  id,
  version,
  reason: z
    .string()
    .trim()
    .min(BILL_VOID_REASON_MIN, {
      message: `Say why in at least ${BILL_VOID_REASON_MIN} characters`,
    })
    .max(BILL_VOID_REASON_MAX, { message: `Use ${BILL_VOID_REASON_MAX} characters or fewer` }),
})
export type VoidBillInput = z.input<typeof voidBillInput>

// Vendor tax details (plan §4, decision 0081) ----------------------------------------------------

export const vendorTaxDetails = z.object({
  vendorId: id,
  name: z.string(),
  kind: z.enum(CONTACT_KINDS),
  resident: z.boolean(),
  state: nigerianState.nullable(),
  /** Declared a small company (0083), and the day it did. */
  smallBusiness: z.boolean(),
  smallCompanyDeclaredOn: isoDate.nullable(),
  /** "From 1 Jan 2027, no WHT …", from the small-supplier rule's first day; null without one. */
  smallBusinessRule: z.string().nullable(),
  taxId: z.object({ form: taxIdShownForm, last4: z.string() }).nullable(),
  vatRegistered: z.boolean(),
  version,
})
export type VendorTaxDetails = z.infer<typeof vendorTaxDetails>

export const vendorTaxInput = z.strictObject({ vendorId: id })

export const updateVendorTaxInput = z
  .strictObject({
    vendorId: id,
    version,
    resident: z.boolean(),
    state: nigerianState.nullable(),
    /**
     * Declared a small company (0083). Companies only: the service refuses it for a person
     * (BAD_REQUEST `small_company_only`), as the form shows it only for a company.
     */
    smallBusiness: z.boolean(),
    /** Required with `smallBusiness` (0083); not after today (checked in the service). */
    smallCompanyDeclaredOn: isoDate.nullable().optional(),
    taxId: z.discriminatedUnion('action', [
      z.strictObject({ action: z.literal('keep') }),
      z.strictObject({ action: z.literal('remove') }),
      /**
       * Checked in the service (BAD_REQUEST `tax_id_format`) with words that never repeat it; only
       * the POST body carries it, and it is never returned (0041).
       */
      z.strictObject({
        action: z.literal('set'),
        form: vendorTaxIdForm,
        number: z.string().max(40),
      }),
    ]),
  })
  .refine((v) => !v.smallBusiness || Boolean(v.smallCompanyDeclaredOn), {
    path: ['smallCompanyDeclaredOn'],
    message: DECLARED_ON_REQUIRED_MESSAGE,
  })
export type UpdateVendorTaxInput = z.input<typeof updateVendorTaxInput>
