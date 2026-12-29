import {
  addDays,
  BILL_DUE_DAYS,
  type Bill,
  type BillLineKind,
  type BillVat,
  billLineAmount,
  billLineVat,
  billTotals,
  Decimal,
  MONEY_LIMIT,
  type ProjectCostRole,
  type Unbilled,
  type UnbilledLine,
  type VendorTaxSummary,
  type WhtCategory,
  whtPrefill,
} from '@vento/shared'

/*
 * New bill's form values and maths (plan §7, rules 2, 5–8). Everything stays text: amounts are
 * decimal strings worked with the shared Decimal helpers, never floats. The shared schema checks
 * the input on submit (bill-input.ts); these work out what the form shows as it is typed.
 */

/** One line block. Fields a kind doesn't use stay as they are, so switching back loses nothing. */
export type FormLine = {
  key: string
  kind: BillLineKind
  purchaseOrderLineId: string | null
  quantity: string
  rate: string
  projectId: string
  phaseId: string
  costRole: ProjectCostRole
  accountId: string
  description: string
  amount: string
  vat: BillVat
  noVatReason: string
  whtCategory: WhtCategory
}

export type BillForm = {
  purchaseOrderId: string | null
  invoiceNumber: string
  invoiceDate: string
  billDate: string
  /** Once someone picks the bill date or due date, the invoice date stops moving it. */
  billDateSet: boolean
  dueDate: string
  dueDateSet: boolean
  invoiceTotal: string
  note: string
  lines: FormLine[]
}

export type BooksDays = { ledgerStartOn: string | null; lockedThrough: string | null }

let counter = 0
const key = () => `line-${++counter}`

const MONEY = /^\d{1,12}(\.\d{1,2})?$/
const QUANTITY = /^\d{1,11}(\.\d{1,3})?$/
/** What a bill can hold: numeric(14,2), the shared limit. */
export const AMOUNT_TOO_LARGE = 'Amount is too large'
export const QUANTITY_TOO_LARGE = 'Quantity is too large'
const QUANTITY_LIMIT = new Decimal('99999999999.999')
const fits = (v: Decimal) => v.gt(0) && v.lte(MONEY_LIMIT)

/** A typed number past what a bill can hold (money: numeric(14,2); quantity: numeric(14,3)). */
export function tooLarge(v: string, as: 'money' | 'quantity' = 'money'): boolean {
  const t = v.trim().replace(/,/g, '')
  if (!/^\d+(\.\d+)?$/.test(t)) return false
  return new Decimal(t).gt(as === 'money' ? MONEY_LIMIT : QUANTITY_LIMIT)
}
export const isMoney = (v: string) => MONEY.test(v.trim()) && fits(new Decimal(v.trim()))
export const isQuantity = (v: string) => QUANTITY.test(v.trim()) && new Decimal(v.trim()).gt(0)

/** A PO line's quantity × rate past what a bill can hold: refused, never worked out (rule 5). */
export function lineTooLarge(line: FormLine): boolean {
  if (line.kind !== 'po' || !isQuantity(line.quantity) || !isMoney(line.rate)) return false
  return new Decimal(line.quantity.trim())
    .times(line.rate.trim())
    .toDecimalPlaces(2)
    .gt(MONEY_LIMIT)
}

/** A line's amount as typed or worked out (quantity × rate for a PO line), or null. */
export function lineAmount(line: FormLine): string | null {
  if (line.kind === 'po') {
    if (!isQuantity(line.quantity) || !isMoney(line.rate) || lineTooLarge(line)) return null
    return billLineAmount(line.quantity.trim(), line.rate.trim())
  }
  return isMoney(line.amount) ? new Decimal(line.amount.trim()).toFixed(2) : null
}

/** VAT at the rule's rate when the line carries it; an old-books line never does (0080). */
export function lineVat(line: FormLine, vatRate: string | null): string {
  const amount = lineAmount(line)
  if (!amount || !vatRate || line.kind === 'old_books' || line.vat !== 'standard') return '0.00'
  return billLineVat(amount, vatRate)
}

export type Footer =
  | { kind: 'too_large' }
  | { kind: 'empty'; lines: string }
  | { kind: 'matches'; lines: string }
  | { kind: 'rounding'; lines: string; difference: string }
  | { kind: 'differs'; lines: string; difference: string }

/** The footer's line (rule 8): the lines against the typed invoice total, within ₦1.00. */
export function footerOf(form: BillForm, vatRate: string | null): Footer {
  const figures = form.lines.map((l) => ({
    amount: lineAmount(l) ?? '0.00',
    vat: lineVat(l, vatRate),
  }))
  const typed = isMoney(form.invoiceTotal) ? form.invoiceTotal.trim() : null
  const sum = figures.reduce((t, f) => t.plus(f.amount).plus(f.vat), new Decimal(0))
  const past = form.lines.some((l) => lineTooLarge(l) || (l.kind !== 'po' && tooLarge(l.amount)))
  if (past || sum.gt(MONEY_LIMIT)) return { kind: 'too_large' }
  const totals = billTotals(figures, typed ?? '0')
  if (!typed) return { kind: 'empty', lines: totals.lines }
  if (!totals.agrees) return { kind: 'differs', lines: totals.lines, difference: totals.rounding }
  if (new Decimal(totals.rounding).isZero()) return { kind: 'matches', lines: totals.lines }
  return { kind: 'rounding', lines: totals.lines, difference: totals.rounding }
}

/** Σ VAT on the bill's PO lines, and what the PO's own rate gives on the same quantities. */
export function vatAgainstPo(
  form: BillForm,
  vatRate: string | null,
  po: Pick<Unbilled, 'lines' | 'vatOnPoRate'> | null,
): { bill: string; po: string } | null {
  if (!po?.vatOnPoRate) return null
  let bill = new Decimal(0)
  let atPo = new Decimal(0)
  for (const l of form.lines) {
    const pl =
      l.kind === 'po' ? po.lines.find((p) => p.purchaseOrderLineId === l.purchaseOrderLineId) : null
    if (!pl || !isQuantity(l.quantity)) continue
    const atPoRate = new Decimal(l.quantity.trim()).times(pl.rate)
    if (lineTooLarge(l) || atPoRate.gt(MONEY_LIMIT)) return null
    bill = bill.plus(lineVat(l, vatRate))
    atPo = atPo.plus(billLineVat(billLineAmount(l.quantity.trim(), pl.rate), po.vatOnPoRate))
  }
  if (bill.eq(atPo)) return null
  return { bill: bill.toFixed(2), po: atPo.toFixed(2) }
}

/**
 * The first day a bill dated by this invoice can be booked: after the start and any lock (0080),
 * never after today (books that start today take today's bills; the server says if not).
 */
export function openDayFor(invoiceDate: string, books: BooksDays, today: string): string {
  const after = [books.ledgerStartOn, books.lockedThrough]
    .filter((d): d is string => d !== null)
    .map((d) => addDays(d, 1))
  // ISO days sort as text, so the latest is the last.
  const open = [invoiceDate, ...after].sort().at(-1) ?? invoiceDate
  return open > today ? today : open
}

/** A new invoice date moves the bill date (rule 2) and the due date (+30 days) unless set. */
export function withInvoiceDate(
  form: BillForm,
  invoiceDate: string,
  books: BooksDays,
  today: string,
): BillForm {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)
  return {
    ...form,
    invoiceDate,
    billDate: valid && !form.billDateSet ? openDayFor(invoiceDate, books, today) : form.billDate,
    dueDate: valid && !form.dueDateSet ? addDays(invoiceDate, BILL_DUE_DAYS) : form.dueDate,
  }
}

type VendorFacts = Pick<VendorTaxSummary, 'roles' | 'trades' | 'vatRegistered'>

const blank = (vendor: VendorFacts | null): Omit<FormLine, 'kind' | 'whtCategory'> => ({
  key: key(),
  purchaseOrderLineId: null,
  quantity: '',
  rate: '',
  projectId: '',
  phaseId: '',
  costRole: 'wip_construction',
  accountId: '',
  description: '',
  amount: '',
  vat: vendor?.vatRegistered ? 'standard' : 'none',
  noVatReason: '',
})

/** Rule 5: each PO line with goods received and not billed, at its unbilled quantity and rate. */
export function poLines(lines: readonly UnbilledLine[], vendor: VendorFacts): FormLine[] {
  return lines
    .filter((l) => new Decimal(l.available).gt(0))
    .map((l) => ({
      ...blank(vendor),
      kind: 'po',
      purchaseOrderLineId: l.purchaseOrderLineId,
      quantity: new Decimal(l.available).toString(),
      rate: new Decimal(l.rate).toFixed(2),
      whtCategory: whtPrefill({ kind: 'po', poLineKind: l.kind }, vendor),
    }))
}

/** **Add line**: a project cost (the PO's project when there is one), an account, or old books. */
export function freeLine(
  kind: Exclude<BillLineKind, 'po'>,
  vendor: VendorFacts,
  projectId = '',
): FormLine {
  const line = { ...blank(vendor), kind, projectId: kind === 'project' ? projectId : '' }
  if (kind === 'old_books') return { ...line, vat: 'none', whtCategory: 'none' }
  return { ...line, whtCategory: whtPrefill({ kind }, vendor) }
}

export function emptyForm(today: string): BillForm {
  return {
    purchaseOrderId: null,
    invoiceNumber: '',
    invoiceDate: '',
    billDate: today,
    billDateSet: false,
    dueDate: addDays(today, BILL_DUE_DAYS),
    dueDateSet: false,
    invoiceTotal: '',
    note: '',
    lines: [],
  }
}

/** A draft's form, as it was saved. */
export function formFromBill(bill: Bill): BillForm {
  return {
    purchaseOrderId: bill.match?.purchaseOrder.id ?? null,
    invoiceNumber: bill.invoiceNumber,
    invoiceDate: bill.invoiceDate,
    billDate: bill.billDate,
    billDateSet: true,
    dueDate: bill.dueDate,
    dueDateSet: true,
    invoiceTotal: bill.totals.invoiceTotal,
    note: bill.note ?? '',
    lines: bill.lines.map((l) => ({
      key: key(),
      kind: l.kind,
      purchaseOrderLineId: l.purchaseOrderLineId,
      quantity: l.quantity ? new Decimal(l.quantity).toString() : '',
      rate: l.rate ?? '',
      projectId: l.project?.id ?? '',
      phaseId: l.phase?.id ?? '',
      costRole: l.costRole ?? 'wip_construction',
      accountId: l.account?.id ?? '',
      description: l.kind === 'po' ? '' : l.description,
      amount: l.kind === 'po' ? '' : l.amount,
      vat: l.vat,
      noVatReason: l.noVatReason ?? '',
      whtCategory: l.whtCategory,
    })),
  }
}

/** Whether the form differs from where it started (the unsaved-changes guard). */
export function sameForm(a: BillForm, b: BillForm): boolean {
  const strip = (f: BillForm) => ({ ...f, lines: f.lines.map(({ key: _, ...l }) => l) })
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b))
}
