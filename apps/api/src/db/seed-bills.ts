import { createHash } from 'node:crypto'
import { addDays, billInput, lagosTodayIso, sendBillInput, updateVendorInput } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { createBill } from '@/modules/finance/bills/draft'
import { sendBill } from '@/modules/finance/bills/send'
import { readUnbilled } from '@/modules/finance/bills/unbilled'
import { getBooks } from '@/modules/ledger/books-settings'
import { updateVendor } from '@/modules/projects/vendors.service'
import { incomingKey, type Storage } from '@/storage'
import type { DbOrTx } from './client'
import { samplePdf } from './sample-files'
import { entities, files, purchaseOrders } from './schema'
import { type Person, seedContextOf } from './seed-subscriptions'

// The golden thread's bills (Finance slice 8 plan §9 "Seed"), fictional, through the real
// services, dated Lagos today (December 2026, after the books' 30 Nov start):
//   - Lagos Roofing Co.'s TIN 31298845-0001 on its contact (Projects' Edit vendor, as Olumide).
//   - BILL-0001: BUA Distributors Ltd for PO-0007, invoice BUA-INV-55821, 2,000 bags at ₦9,800,
//     ₦19,600,000.00 + VAT ₦1,470,000.00, recorded by Olumide and approved by Aisha through the
//     engine; unpaid, due 30 days after its bill date. 2120 for BUA and the project is nil after.
//   - BILL-0002: Lagos Roofing Co., roofing works ₦25,000,000.00 + VAT ₦1,875,000.00, project cost
//     on Victoria Gardens Phase 2's roofing phase, building construction, waiting for Aisha.
// Olumide records both, so Aisha (Finance) is the one who approves. Idempotent: a bill found by
// its vendor and invoice number (not void) is taken as it stands and moved on only as far as
// this seed takes it.

const COMPANY = 'Victoria Gardens Dev. Ltd'
const PROJECT = 'Victoria Gardens Phase 2'
const PO = 'PO-0007'
const ROOFER = 'Lagos Roofing Co.'
const ROOFER_TIN = '31298845-0001'
const BUA_INVOICE = 'BUA-INV-55821'
const ROOF_INVOICE = 'LRC-INV-2026-118'
const DUE_DAYS = 30

export type BillsSeedInput = {
  organizationId: string
  olumide: Person
  aisha: Person
  storage: Storage
  /** Lagos today; the tests pin it. */
  today?: string
}

/** After the run: bills approved and waiting (each 0 or 1). */
export type BillsSeedResult = { approved: number; waiting: number }

type Found = { id: string; status: string; version: number; request: string | null }

async function billOf(db: DbOrTx, organizationId: string, vendorId: string, invoice: string) {
  const r = await db.execute<Found>(sql`
    select id, status::text, version, approval_request_id as request from vendor_bills
    where organization_id = ${organizationId} and vendor_id = ${vendorId}
      and invoice_number = ${invoice} and status <> 'void'
    limit 1`)
  return r.rows[0] ?? null
}

async function vendorOf(db: DbOrTx, organizationId: string, name: string) {
  const r = await db.execute<{ id: string; tin: string | null; version: number }>(sql`
    select c.id, c.tin, v.version from contacts c
    join vendor_profiles v on v.organization_id = c.organization_id and v.contact_id = c.id
    where c.organization_id = ${organizationId} and c.name = ${name} and c.archived_at is null`)
  const v = r.rows[0]
  if (!v) throw new Error(`Seed bills: ${name} is missing`)
  return v
}

/** A one-page invoice PDF uploaded by the context's person, ready to attach. */
async function invoicePdf(ctx: ServiceContext, title: string, name: string) {
  return ctx.db.transaction(async (tx) => {
    const bytes = samplePdf(title)
    const [idRow] = (await tx.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
    if (!idRow) throw new Error('uuidv7() returned nothing')
    const key = incomingKey(ctx.organizationId, idRow.id)
    await ctx.storage.putObject(key, bytes, 'application/pdf')
    await tx.insert(files).values({
      id: idRow.id,
      organizationId: ctx.organizationId,
      purpose: 'vendor_invoice',
      status: 'ready',
      objectKey: key,
      originalName: `${name}.pdf`,
      declaredType: 'application/pdf',
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      uploadedByUserId: ctx.user.id,
      completedAt: new Date(),
    })
    return idRow.id
  })
}

async function ids(db: DbOrTx, organizationId: string) {
  const [company] = await db
    .select({ id: entities.id })
    .from(entities)
    .where(and(eq(entities.organizationId, organizationId), eq(entities.name, COMPANY)))
  const [po] = await db
    .select({ id: purchaseOrders.id })
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.organizationId, organizationId), eq(purchaseOrders.reference, PO)))
  const roof = await db.execute<{ project: string; phase: string }>(sql`
    select p.id as project, ph.id as phase from projects p
    join project_phases ph on ph.organization_id = p.organization_id and ph.project_id = p.id
    where p.organization_id = ${organizationId} and p.name = ${PROJECT} and ph.phase = 'roofing'`)
  const r = roof.rows[0]
  if (!company || !po || !r)
    throw new Error('Seed bills: company, PO-0007 or the roof phase missing')
  return { companyId: company.id, poId: po.id, projectId: r.project, phaseId: r.phase }
}

/** Sends a draft for approval, saying why, as the person who made it. */
async function send(ctx: ServiceContext, bill: { id: string; version: number }, reason: string) {
  const out = await sendBill(
    ctx,
    sendBillInput.parse({ id: bill.id, version: bill.version, reason }),
  )
  return out.bill.waiting?.requestId ?? null
}

export async function seedBills(db: DbOrTx, input: BillsSeedInput): Promise<BillsSeedResult> {
  const today = input.today ?? lagosTodayIso()
  const olumide = await seedContextOf(db, { ...input, grace: input.olumide })
  const aisha = await seedContextOf(db, { ...input, grace: input.aisha })
  if (!olumide.features.has('finance.vendor_bills')) return { approved: 0, waiting: 0 }
  const { companyId, poId, projectId, phaseId } = await ids(db, input.organizationId)
  if (!(await getBooks(olumide, companyId)).startedAt) return { approved: 0, waiting: 0 }

  const roofer = await vendorOf(db, input.organizationId, ROOFER)
  if (!roofer.tin) {
    await updateVendor(
      olumide,
      updateVendorInput.parse({ id: roofer.id, expectedVersion: roofer.version, tin: ROOFER_TIN }),
    )
  }
  const bua = await vendorOf(db, input.organizationId, 'BUA Distributors Ltd')
  const dates = { invoiceDate: today, billDate: today, dueDate: addDays(today, DUE_DAYS) }

  let cement = await billOf(db, input.organizationId, bua.id, BUA_INVOICE)
  if (!cement) {
    const unbilled = await readUnbilled(olumide, { purchaseOrderId: poId })
    const made = await createBill(
      olumide,
      billInput.parse({
        entityId: companyId,
        vendorId: bua.id,
        purchaseOrderId: poId,
        invoiceNumber: BUA_INVOICE,
        ...dates,
        invoiceTotal: '21070000.00',
        invoiceFileId: await invoicePdf(
          olumide,
          'BUA Distributors Ltd · BUA-INV-55821',
          BUA_INVOICE,
        ),
        lines: unbilled.lines.map((l) => ({
          kind: 'po',
          purchaseOrderLineId: l.purchaseOrderLineId,
          quantity: l.available,
          rate: '9800',
          vat: 'standard',
          whtCategory: 'supply_goods',
        })),
      }),
    )
    cement = { id: made.id, status: made.status, version: made.version, request: null }
  }
  if (cement.status === 'draft') {
    cement.request = await send(olumide, cement, 'Cement for PO-0007, both deliveries checked.')
    cement.status = 'waiting'
  }
  if (cement.status === 'waiting' && cement.request) {
    await decide(aisha, { requestId: cement.request, decision: 'approve' }, approvalPlugins())
    cement.status = 'approved'
  }

  let roof = await billOf(db, input.organizationId, roofer.id, ROOF_INVOICE)
  if (!roof) {
    const made = await createBill(
      olumide,
      billInput.parse({
        entityId: companyId,
        vendorId: roofer.id,
        purchaseOrderId: null,
        invoiceNumber: ROOF_INVOICE,
        ...dates,
        invoiceTotal: '26875000.00',
        invoiceFileId: await invoicePdf(olumide, 'Lagos Roofing Co. · roofing works', ROOF_INVOICE),
        lines: [
          {
            kind: 'project',
            projectId,
            phaseId,
            costRole: 'wip_construction',
            description: 'Roofing works, Blocks A and B',
            amount: '25000000.00',
            vat: 'standard',
            whtCategory: 'building_construction',
          },
        ],
      }),
    )
    roof = { id: made.id, status: made.status, version: made.version, request: null }
  }
  if (roof.status === 'draft') {
    roof.request = await send(olumide, roof, 'Roofing works certified by Kunle on site.')
    roof.status = 'waiting'
  }
  return {
    approved: ['approved', 'part_paid', 'paid'].includes(cement.status) ? 1 : 0,
    waiting: roof.status === 'waiting' ? 1 : 0,
  }
}
