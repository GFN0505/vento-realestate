import { ORPCError } from '@orpc/client'
import {
  type BillInput,
  type BillLineInput,
  billInput,
  Decimal,
  invoiceTotalDiffersMessage,
  NO_VAT_REASON_NEEDED_MESSAGE,
  overUnbilledMessage,
  type UnbilledLine,
  type UpdateBillInput,
  updateBillInput,
} from '@vento/shared'
import { errorReason } from '@vento/ui/lib/error-data'
import {
  AMOUNT_TOO_LARGE,
  type BillForm,
  type FormLine,
  footerOf,
  isQuantity,
  lineTooLarge,
  QUANTITY_TOO_LARGE,
  tooLarge,
} from './bill-values'

/*
 * New bill's form → the shared input (plan §4), checked with the shared schema, plus what the
 * form can say before the server does: more than is unbilled (rule 5), a VAT-registered vendor's
 * line with no VAT and no reason (rule 7), and an invoice total ₦1.00 or more off (rule 8).
 * Problems are keyed by the field's path: "invoiceNumber", "lines.0.quantity".
 */

export type BillProblems = Record<string, string>

type Context = {
  vendorId: string
  vatRegistered: boolean
  vatRate: string | null
  /** The picked PO's lines with what's still available to this bill. */
  poLines: readonly UnbilledLine[]
  poReference: string | null
  invoiceFileId: string | null
}

const reasonOf = (l: FormLine) =>
  l.vat === 'none' && l.noVatReason.trim() ? { noVatReason: l.noVatReason.trim() } : {}

function lineInput(l: FormLine): BillLineInput | Record<string, unknown> {
  const vat = { vat: l.vat, ...reasonOf(l), whtCategory: l.whtCategory }
  switch (l.kind) {
    case 'po':
      return {
        kind: 'po',
        purchaseOrderLineId: l.purchaseOrderLineId ?? '',
        quantity: l.quantity.trim(),
        rate: l.rate.trim(),
        ...vat,
      }
    case 'project':
      return {
        kind: 'project',
        projectId: l.projectId,
        phaseId: l.phaseId,
        costRole: l.costRole,
        description: l.description,
        amount: l.amount.trim(),
        ...vat,
      }
    case 'account':
      return {
        kind: 'account',
        accountId: l.accountId,
        ...(l.projectId && { projectId: l.projectId }),
        description: l.description,
        amount: l.amount.trim(),
        ...vat,
      }
    default:
      return {
        kind: 'old_books',
        ...(l.description.trim() && { description: l.description }),
        amount: l.amount.trim(),
        whtCategory: l.whtCategory,
      }
  }
}

/** What the schema can't know: the unbilled goods, the vendor's VAT and the invoice total. */
function formProblems(form: BillForm, ctx: Context): BillProblems {
  const problems: BillProblems = {}
  form.lines.forEach((l, i) => {
    const pl = ctx.poLines.find((p) => p.purchaseOrderLineId === l.purchaseOrderLineId)
    if (
      l.kind === 'po' &&
      pl &&
      isQuantity(l.quantity) &&
      new Decimal(l.quantity.trim()).gt(pl.available)
    ) {
      problems[`lines.${i}.quantity`] = overUnbilledMessage(
        pl.available,
        pl.unit,
        ctx.poReference ?? 'the PO',
      )
    }
    if (lineTooLarge(l)) problems[`lines.${i}.quantity`] = AMOUNT_TOO_LARGE
    if (l.kind === 'po' && tooLarge(l.quantity, 'quantity')) {
      problems[`lines.${i}.quantity`] = QUANTITY_TOO_LARGE
    }
    if (l.kind === 'po' && tooLarge(l.rate)) problems[`lines.${i}.rate`] = AMOUNT_TOO_LARGE
    if (l.kind !== 'po' && tooLarge(l.amount)) problems[`lines.${i}.amount`] = AMOUNT_TOO_LARGE
    if (l.kind !== 'old_books' && ctx.vatRegistered && l.vat === 'none' && !l.noVatReason.trim()) {
      problems[`lines.${i}.noVatReason`] = NO_VAT_REASON_NEEDED_MESSAGE
    }
  })
  const footer = footerOf(form, ctx.vatRate)
  if (footer.kind === 'too_large' || tooLarge(form.invoiceTotal)) {
    problems.invoiceTotal = AMOUNT_TOO_LARGE
  }
  if (footer.kind === 'differs') {
    problems.invoiceTotal = invoiceTotalDiffersMessage(footer.lines, form.invoiceTotal.trim())
  }
  return problems
}

/** A missing pick reads as what to do, never the schema's "Invalid ID". */
const PICK_WORDS: Record<string, string> = {
  projectId: 'Choose a project',
  phaseId: 'Choose a phase',
  accountId: 'Choose an account',
}

type Parsed<T> = { ok: true; input: T } | { ok: false; problems: BillProblems }

function fields(form: BillForm, ctx: Context) {
  return {
    vendorId: ctx.vendorId,
    purchaseOrderId: form.purchaseOrderId,
    invoiceNumber: form.invoiceNumber,
    invoiceDate: form.invoiceDate,
    billDate: form.billDate,
    dueDate: form.dueDate,
    invoiceTotal: form.invoiceTotal.trim(),
    invoiceFileId: ctx.invoiceFileId,
    ...(form.note.trim() && { note: form.note }),
    lines: form.lines.map(lineInput),
  }
}

function check<T>(
  result:
    | { success: true; data: unknown }
    | {
        success: false
        error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }
      },
  form: BillForm,
  ctx: Context,
  raw: T,
): Parsed<T> {
  const problems = formProblems(form, ctx)
  if (!result.success) {
    for (const issue of result.error.issues) {
      const k = issue.path.map(String).join('.')
      const last = String(issue.path.at(-1))
      problems[k] ??= PICK_WORDS[last] ?? issue.message
    }
  }
  if (Object.keys(problems).length > 0) return { ok: false, problems }
  return { ok: true, input: raw }
}

export function createBillInput(entityId: string, form: BillForm, ctx: Context): Parsed<BillInput> {
  const raw = { entityId, ...fields(form, ctx) } as BillInput
  return check(billInput.safeParse(raw), form, ctx, raw)
}

export function changeBillInput(
  base: { id: string; version: number },
  form: BillForm,
  ctx: Context,
): Parsed<UpdateBillInput> {
  const raw = { ...base, ...fields(form, ctx) } as UpdateBillInput
  return check(updateBillInput.safeParse(raw), form, ctx, raw)
}

const LINE_FIELDS: Record<string, string> = {
  quantity: 'quantity',
  vat: 'vat',
  reason: 'noVatReason',
  project: 'projectId',
  phase: 'phaseId',
  account: 'accountId',
  amount: 'amount',
  line: 'quantity',
}

/**
 * Where a server refusal belongs (its `data.field` and `data.position`): "lines.1.quantity",
 * "invoiceNumber"; null when it belongs above the buttons. The words are the server's.
 */
export function refusalKey(error: unknown): string | null {
  if (!(error instanceof ORPCError) || !errorReason(error)) return null
  const data = error.data as { field?: unknown; position?: unknown } | undefined
  const field = typeof data?.field === 'string' ? data.field : null
  if (!field) return null
  if (typeof data?.position === 'number') {
    return `lines.${data.position - 1}.${LINE_FIELDS[field] ?? 'amount'}`
  }
  if (field === 'invoiceFile') return 'invoiceFile'
  if (field === 'purchaseOrder' || field === 'vendor') return 'vendor'
  return field
}
