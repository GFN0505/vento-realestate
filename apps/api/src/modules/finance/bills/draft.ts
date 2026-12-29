import {
  BILL_DATE_IN_FUTURE_MESSAGE,
  BILL_STALE_MESSAGE,
  BILL_VENDOR_FIXED_MESSAGE,
  type Bill,
  billBooksNotStartedMessage,
  type billInput,
  billNotDraftMessage,
  billNumber,
  billTotals,
  billVendorArchivedMessage,
  INVOICE_EXISTS_RACE_MESSAGE,
  invoiceExistsMessage,
  invoiceKey,
  invoiceTotalDiffersMessage,
  lagosTodayIso,
  poNotBillableMessage,
  poOtherVendorMessage,
  projectOfCompanyMessage,
  TOTALS_TOO_LARGE_MESSAGE,
  type updateBillInput,
} from '@vento/shared'
import { and, eq, ne, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { purchaseOrders, vendorBillLines, vendorBillReceiptLines, vendorBills } from '@/db/schema'
import { nextEntityNumber } from '@/lib/counters'
import { badRequest, conflict, isUniqueViolation, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { attachFile, keepUpload } from '@/modules/files/files.records'
import {
  booksClosedError,
  type Company,
  closedFor,
  companyInScope,
  holdBooks,
  readBooks,
  sourceClosedError,
} from '@/modules/ledger/seam'
import { ruleOn } from '@/platform/statutory'
import { type ResolvedLine, resolveLines } from './lines'
import { assertOldBooksLeft } from './old-books'
import { readBill } from './read'
import { type Delivery, type PoHead, poDeliveries, poHead } from './unbilled'
import { vendorTaxSummaryOf } from './vendor-tax'

// Recording and changing a draft bill (Finance slice 8 plan §5 "Create and update a draft"). One
// transaction, in goods received's lock order (books → project → PO): the company's posting lock
// (shared) and its books FOR SHARE, the bill FOR UPDATE (update), every project the bill names
// FOR KEY SHARE in id order, the PO FOR UPDATE, then its live delivery lines FOR SHARE in id
// order. The project share comes before the PO because the line insert's foreign key takes it
// anyway: taken after the PO, it waits on a delivery that holds the project and wants the PO. Nothing posts: a draft holds what it takes from deliveries (Q5) until it is
// approved (PR 2) or voided. Audited with dates, totals and counts, never a tax ID.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user' | 'storage'>
type CreateInput = z.output<typeof billInput>
type UpdateInput = z.output<typeof updateBillInput>
type Fields = Omit<CreateInput, 'entityId'>
type BillRecord = typeof vendorBills.$inferSelect

const stale = () => conflict('stale', BILL_STALE_MESSAGE)

/** Why a bill that isn't a draft can't change. */
export function notADraft(bill: Pick<BillRecord, 'number' | 'status'>) {
  const status =
    bill.status === 'waiting' ? 'waiting' : bill.status === 'approved' ? 'approved' : 'other'
  return conflict(
    bill.status === 'void' ? 'bill_void' : 'bill_not_draft',
    billNotDraftMessage(bill.number, status),
  )
}

/** Rule 1 and rule 2 (0080): the books started, no date after today, the bill date open. */
async function checkBooksAndDates(tx: DbOrTx, org: string, company: Company, f: Fields) {
  await holdBooks(tx, org, company.id)
  const books = await readBooks(tx, org, company.id)
  if (!books?.startedAt) {
    throw conflict('books_not_started', billBooksNotStartedMessage(company.name))
  }
  const today = lagosTodayIso()
  for (const [field, day] of [
    ['invoiceDate', f.invoiceDate],
    ['billDate', f.billDate],
  ] as const) {
    if (day > today) throw badRequest('date_in_future', BILL_DATE_IN_FUTURE_MESSAGE, { field })
  }
  const closed = closedFor(books, f.billDate)
  if (closed) throw booksClosedError(books, closed, f.billDate)
}

type Vendor = NonNullable<Awaited<ReturnType<typeof vendorTaxSummaryOf>>>

async function liveVendor(tx: DbOrTx, org: string, vendorId: string): Promise<Vendor> {
  const vendor = await vendorTaxSummaryOf(tx, org, vendorId)
  if (!vendor) throw notFound()
  if (vendor.archived) {
    throw conflict('vendor_archived', billVendorArchivedMessage(vendor.name))
  }
  return vendor
}

/** Rule 4: the vendor's PO in the bill's company, approved or later and not cancelled. */
async function billablePo(
  tx: DbOrTx,
  ctx: Ctx,
  company: Company,
  vendor: Vendor,
  purchaseOrderId: string | null,
  excludeBillId: string | null,
): Promise<{ po: PoHead | null; deliveries: Delivery[] }> {
  if (!purchaseOrderId) return { po: null, deliveries: [] }
  const po = await poHead(tx, ctx, purchaseOrderId, true)
  if (!po) throw notFound()
  if (po.entityId !== company.id) {
    throw badRequest('project_other_company', projectOfCompanyMessage(company.name), {
      field: 'purchaseOrder',
    })
  }
  if (po.vendorId !== vendor.id) {
    throw badRequest('po_other_vendor', poOtherVendorMessage(po.reference, vendor.name), {
      field: 'purchaseOrder',
    })
  }
  if (po.status === 'draft' || po.status === 'cancelled') {
    throw conflict('po_not_billable', poNotBillableMessage(po.reference, po.status), {
      field: 'purchaseOrder',
    })
  }
  const deliveries = await poDeliveries(tx, ctx.organizationId, po.id, {
    excludeBillId,
    lock: true,
  })
  return { po, deliveries }
}

/** Rule 3: one live bill per vendor invoice in the company. */
async function assertInvoiceFree(
  tx: DbOrTx,
  org: string,
  company: Company,
  vendor: Vendor,
  invoiceNumber: string,
  excludeBillId: string | null,
) {
  const [taken] = await tx
    .select({ id: vendorBills.id, number: vendorBills.number })
    .from(vendorBills)
    .where(
      and(
        eq(vendorBills.organizationId, org),
        eq(vendorBills.entityId, company.id),
        eq(vendorBills.vendorId, vendor.id),
        eq(vendorBills.invoiceKey, invoiceKey(invoiceNumber)),
        ne(vendorBills.status, 'void'),
        excludeBillId ? ne(vendorBills.id, excludeBillId) : undefined,
      ),
    )
  if (taken) {
    throw conflict(
      'invoice_exists',
      invoiceExistsMessage(invoiceNumber, vendor.name, taken.number),
      {
        bill: taken,
        field: 'invoiceNumber',
      },
    )
  }
}

/** Rule 8: the lines and the typed total agree within ₦1.00; past numeric(14,2) is refused. */
function totalsOf(lines: readonly ResolvedLine[], invoiceTotal: string) {
  let totals: ReturnType<typeof billTotals>
  try {
    totals = billTotals(
      lines.map((l) => ({ amount: l.amount, vat: l.vatAmount })),
      invoiceTotal,
    )
  } catch (error) {
    if (error instanceof RangeError) {
      throw badRequest('amount_too_large', TOTALS_TOO_LARGE_MESSAGE, { field: 'invoiceTotal' })
    }
    throw error
  }
  if (!totals.agrees) {
    throw conflict(
      'invoice_total_differs',
      invoiceTotalDiffersMessage(totals.lines, invoiceTotal),
      {
        field: 'invoiceTotal',
      },
    )
  }
  return totals
}

type Worked = {
  company: Company
  vendor: Vendor
  po: PoHead | null
  lines: ResolvedLine[]
  totals: ReturnType<typeof totalsOf>
  vatRule: { id: string; value: string } | null
}

/**
 * Every project the bill names, FOR KEY SHARE in id order: the PO's (read unlocked, it never
 * changes) and each free line's. Goods received holds the project FOR UPDATE before the PO, so
 * a bill queues here behind it rather than holding the PO it wants.
 */
async function holdProjects(tx: DbOrTx, org: string, f: Fields): Promise<void> {
  const ids = new Set<string>()
  if (f.purchaseOrderId) {
    const [po] = await tx
      .select({ projectId: purchaseOrders.projectId })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.organizationId, org), eq(purchaseOrders.id, f.purchaseOrderId)))
    if (po) ids.add(po.projectId)
  }
  for (const l of f.lines) {
    if ((l.kind === 'project' || l.kind === 'account') && l.projectId) ids.add(l.projectId)
  }
  if (ids.size === 0) return
  await tx.execute(sql`
    select id from projects
    where organization_id = ${org} and id in (${sql.join(
      [...ids].sort().map((v) => sql`${v}::uuid`),
      sql`, `,
    )})
    order by id
    for key share
  `)
}

/** Everything checked and worked out, under the locks, before anything is written. */
async function work(
  tx: DbOrTx,
  ctx: Ctx,
  company: Company,
  f: Fields,
  excludeBillId: string | null,
): Promise<Worked> {
  const org = ctx.organizationId
  await checkBooksAndDates(tx, org, company, f)
  await holdProjects(tx, org, f)
  const vendor = await liveVendor(tx, org, f.vendorId)
  const { po, deliveries } = await billablePo(
    tx,
    ctx,
    company,
    vendor,
    f.purchaseOrderId,
    excludeBillId,
  )
  await assertInvoiceFree(tx, org, company, vendor, f.invoiceNumber, excludeBillId)
  const rule = vendor.vatRegistered ? await ruleOn(tx, 'vat.standard_rate', f.billDate) : null
  let lines: ResolvedLine[]
  try {
    lines = await resolveLines(
      tx,
      {
        organizationId: org,
        company,
        vendor,
        po,
        deliveries,
        vatRate: rule?.value ?? null,
      },
      f.lines,
    )
  } catch (error) {
    if (error instanceof RangeError) {
      throw badRequest('amount_too_large', TOTALS_TOO_LARGE_MESSAGE, { field: 'amount' })
    }
    throw error
  }
  // Drafts hold their old-books amounts, as PO lines hold goods (plan Q5).
  const oldBooks = lines.filter((l) => l.kind === 'old_books')
  await assertOldBooksLeft(tx, org, company.id, oldBooks, excludeBillId)
  const totals = totalsOf(lines, f.invoiceTotal)
  return { company, vendor, po, lines, totals, vatRule: rule }
}

const billFields = (ctx: Ctx, f: Fields, w: Worked) => ({
  purchaseOrderId: w.po?.id ?? null,
  invoiceNumber: f.invoiceNumber,
  invoiceDate: f.invoiceDate,
  billDate: f.billDate,
  dueDate: f.dueDate,
  subtotal: w.totals.subtotal,
  vatAmount: w.totals.vat,
  roundingAmount: w.totals.rounding,
  total: w.totals.total,
  invoiceTotal: f.invoiceTotal,
  vatRuleId: w.vatRule?.id ?? null,
  vatRate: w.vatRule?.value ?? null,
  invoiceFileId: f.invoiceFileId,
  note: f.note ?? null,
  updatedByUserId: ctx.user.id,
})

async function writeLines(
  tx: DbOrTx,
  org: string,
  bill: Pick<BillRecord, 'id' | 'entityId'>,
  lines: readonly ResolvedLine[],
) {
  const inserted = await tx
    .insert(vendorBillLines)
    .values(
      lines.map((l) => ({
        organizationId: org,
        entityId: bill.entityId,
        billId: bill.id,
        position: l.position,
        kind: l.kind,
        purchaseOrderLineId: l.purchaseOrderLineId,
        projectId: l.projectId,
        phaseId: l.phaseId,
        costRole: l.costRole,
        accountId: l.accountId,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
        rate: l.rate,
        poRate: l.poRate,
        amount: l.amount,
        vatAmount: l.vatAmount,
        noVatReason: l.noVatReason,
        whtCategory: l.whtCategory,
      })),
    )
    .returning({ id: vendorBillLines.id, position: vendorBillLines.position })
  const idAt = new Map(inserted.map((r) => [r.position, r.id]))
  const takes = lines.flatMap((l) =>
    l.takes.map((t) => {
      const billLineId = idAt.get(l.position)
      if (!billLineId) throw new Error('a bill line was not written')
      return {
        organizationId: org,
        entityId: bill.entityId,
        billId: bill.id,
        billLineId,
        goodsReceiptId: t.goodsReceiptId,
        goodsReceiptLineId: t.goodsReceiptLineId,
        purchaseOrderLineId: t.purchaseOrderLineId,
        quantity: t.quantity,
      }
    }),
  )
  if (takes.length > 0) await tx.insert(vendorBillReceiptLines).values(takes)
}

async function clearLines(tx: DbOrTx, org: string, billId: string) {
  await tx
    .delete(vendorBillReceiptLines)
    .where(
      and(
        eq(vendorBillReceiptLines.organizationId, org),
        eq(vendorBillReceiptLines.billId, billId),
      ),
    )
  await tx
    .delete(vendorBillLines)
    .where(and(eq(vendorBillLines.organizationId, org), eq(vendorBillLines.billId, billId)))
}

/** A line as the audit trail keeps it: what it is, what it points at, its amount and VAT. */
type LineSummary = { kind: string; target: string | null; amount: string; vat: string }

const summaryOf = (l: {
  kind: string
  purchaseOrderLineId: string | null
  projectId: string | null
  accountId: string | null
  amount: string
  vatAmount: string
}): LineSummary => ({
  kind: l.kind,
  // A PO line names its PO line, an account line its account, a project line its project.
  target: l.purchaseOrderLineId ?? l.accountId ?? l.projectId,
  amount: l.amount,
  vat: l.vatAmount,
})

/** The bill's lines before a change, in position order, as the audit trail keeps them. */
async function linesBefore(tx: DbOrTx, org: string, billId: string): Promise<LineSummary[]> {
  const rows = await tx
    .select({
      kind: vendorBillLines.kind,
      purchaseOrderLineId: vendorBillLines.purchaseOrderLineId,
      projectId: vendorBillLines.projectId,
      accountId: vendorBillLines.accountId,
      amount: vendorBillLines.amount,
      vatAmount: vendorBillLines.vatAmount,
    })
    .from(vendorBillLines)
    .where(and(eq(vendorBillLines.organizationId, org), eq(vendorBillLines.billId, billId)))
    .orderBy(vendorBillLines.position)
  return rows.map(summaryOf)
}

/** What the audit trail keeps of a bill: no tax ID, no line descriptions. */
const auditShape = (
  b: Pick<
    BillRecord,
    | 'invoiceNumber'
    | 'invoiceDate'
    | 'billDate'
    | 'dueDate'
    | 'subtotal'
    | 'vatAmount'
    | 'roundingAmount'
    | 'total'
    | 'purchaseOrderId'
  >,
  lines: readonly LineSummary[],
) => ({
  invoiceNumber: b.invoiceNumber,
  invoiceDate: b.invoiceDate,
  billDate: b.billDate,
  dueDate: b.dueDate,
  subtotal: b.subtotal,
  vat: b.vatAmount,
  rounding: b.roundingAmount,
  total: b.total,
  purchaseOrderId: b.purchaseOrderId,
  lineCount: lines.length,
  lines,
})

/** A raced write's guard or unique key, as the service's own refusal. */
function mapRace(error: unknown): never {
  const closed = sourceClosedError(error)
  if (closed) throw closed
  if (isUniqueViolation(error, 'vendor_bills_invoice_unique')) {
    throw conflict('invoice_exists', INVOICE_EXISTS_RACE_MESSAGE, {
      field: 'invoiceNumber',
    })
  }
  throw error
}

/**
 * A superseded invoice file stays attached and kept: files guards (0019, decision 0025) never let
 * an attached file go, so the audit row of the change records which file it replaced, in the same
 * transaction, and the superseded file is never an orphan nothing names.
 */
function replacedFile(was: string | null, now: string | null) {
  return was && was !== now ? { invoiceFileReplaced: { from: was, to: now } } : {}
}

async function attachInvoice(tx: DbOrTx, ctx: Ctx, fileId: string | null, held: string | null) {
  if (!fileId || fileId === held) return
  await attachFile(tx, ctx, fileId, 'vendor_invoice', { kept: true })
}

/**
 * `bills.create`: a new draft. CONFLICT `books_not_started`, `books_locked`,
 * `books_before_start`, `invoice_exists`, `over_unbilled`, `invoice_total_differs`,
 * `vat_rule_missing`, `vendor_archived`, `po_not_billable`, `account_not_allowed`; BAD_REQUEST
 * `date_in_future`, `project_other_company`, `po_other_vendor`, `project_needed`,
 * `no_vat_reason`, `amount_too_large`, `file_unavailable`.
 */
export async function createBill(ctx: Ctx, input: CreateInput): Promise<Bill> {
  if (input.invoiceFileId) await keepUpload(ctx, input.invoiceFileId, 'vendor_invoice')
  return ctx.db.transaction(async (tx) => {
    const org = ctx.organizationId
    const company = await companyInScope(tx, ctx, input.entityId)
    const w = await work(tx, ctx, company, input, null)
    await attachInvoice(tx, ctx, input.invoiceFileId, null)
    const number = billNumber(await nextEntityNumber(tx, org, company.id, 'vendor_bill'))
    const [bill] = await tx
      .insert(vendorBills)
      .values({
        organizationId: org,
        entityId: company.id,
        number,
        vendorId: w.vendor.id,
        createdByUserId: ctx.user.id,
        ...billFields(ctx, input, w),
        updatedByUserId: null,
      })
      .returning()
      .catch(mapRace)
    if (!bill) throw new Error('the bill was not written')
    await writeLines(tx, org, bill, w.lines)
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.bill.created',
      actor: actorOf(ctx),
      target: { type: 'vendor_bill', id: bill.id, label: bill.number },
      after: auditShape(bill, w.lines.map(summaryOf)),
      metadata: { entityId: company.id, vendorId: w.vendor.id, vendor: w.vendor.name },
    })
    return readBill(tx, ctx, bill.id)
  })
}

/** The bill's company and invoice file (unlocked), for the lock order and the upload copy. */
async function billHead(tx: DbOrTx, org: string, id: string) {
  const [row] = await tx
    .select({ entityId: vendorBills.entityId, invoiceFileId: vendorBills.invoiceFileId })
    .from(vendorBills)
    .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, id)))
  return row ?? null
}

/** `bills.update`: as create, plus NOT_FOUND, CONFLICT `stale`, `bill_not_draft`, `bill_void`. */
export async function updateBill(ctx: Ctx, input: UpdateInput): Promise<Bill> {
  const org = ctx.organizationId
  const head = await billHead(ctx.db, org, input.id)
  if (!head) throw notFound()
  if (input.invoiceFileId && input.invoiceFileId !== head.invoiceFileId) {
    await keepUpload(ctx, input.invoiceFileId, 'vendor_invoice')
  }
  return ctx.db.transaction(async (tx) => {
    const company = await companyInScope(tx, ctx, head.entityId)
    await holdBooks(tx, org, company.id)
    const [before] = await tx
      .select()
      .from(vendorBills)
      .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, input.id)))
      .for('update')
    if (!before || before.entityId !== company.id) throw notFound()
    if (before.status !== 'draft') throw notADraft(before)
    if (before.version !== input.version) throw stale()
    if (input.vendorId !== before.vendorId) {
      throw badRequest('po_other_vendor', BILL_VENDOR_FIXED_MESSAGE, { field: 'vendor' })
    }
    const was = await linesBefore(tx, org, before.id)
    const w = await work(tx, ctx, company, input, before.id)
    await attachInvoice(tx, ctx, input.invoiceFileId, before.invoiceFileId)
    await clearLines(tx, org, before.id)
    const [bill] = await tx
      .update(vendorBills)
      .set({
        ...billFields(ctx, input, w),
        version: sql`${vendorBills.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(vendorBills.organizationId, org), eq(vendorBills.id, before.id)))
      .returning()
      .catch(mapRace)
    if (!bill) throw new Error('the bill vanished under its lock')
    await writeLines(tx, org, bill, w.lines)
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.bill.updated',
      actor: actorOf(ctx),
      target: { type: 'vendor_bill', id: bill.id, label: bill.number },
      before: auditShape(before, was),
      after: auditShape(bill, w.lines.map(summaryOf)),
      metadata: {
        entityId: company.id,
        vendorId: w.vendor.id,
        vendor: w.vendor.name,
        ...replacedFile(before.invoiceFileId, bill.invoiceFileId),
      },
    })
    return readBill(tx, ctx, bill.id)
  })
}
