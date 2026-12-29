import type { BillInput, BillLineInput } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { vendorBills } from '@/db/schema'
import { cr, dr, ledgerWorld, START, writeEntry } from '@/modules/ledger/ledger.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import {
  contextFor,
  createGoodsReceipt,
  createMember,
  createPurchaseOrder,
  createReadyFile,
  createVendor,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'

// The bills tests' world (Finance slice 8 plan §9), on the ledger's: Victoria Gardens Dev. Ltd
// with its books started on 30 Nov 2026, Parkview Homes Ltd not started, a project in Victoria
// Gardens and BUA Distributors Ltd (VAT registered). PO-0001 for 2,000 bags of cement at ₦9,800,
// approved; GRN-0001 accepted 1,200 bags on 3 Dec, GRN-0002 800 bags on 5 Dec. Tunde is Finance.

export const INVOICE_DATE = '2026-12-10'
export const DUE = '2027-01-09'

export async function billsWorld(tx: DbOrTx) {
  const w = await ledgerWorld(tx)
  const storage = createMemoryStorage()
  // The ledger world's BUA Distributors Ltd: a VAT-registered company.
  const bua = w.vendor
  const roofer = await createVendor(tx, w.org, {
    name: 'Ade Okafor',
    kind: 'individual',
    roles: ['vendor', 'contractor'],
    trades: ['roofing'],
    vatRegistered: false,
  })
  const po = await createPurchaseOrder(
    tx,
    w.org,
    w.project,
    { id: bua.id, vatRegistered: true },
    { status: 'approved', poDate: '2026-12-01' },
  )
  const poLine = po.lines[0]
  if (!poLine) throw new Error('the PO has no line')
  const grn1 = await createGoodsReceipt(tx, w.org, po, {
    lines: [{ accepted: '1200' }],
    receivedOn: '2026-12-03',
    receivedAt: new Date('2026-12-03T10:00:00Z'),
  })
  const grn2 = await createGoodsReceipt(tx, w.org, po, {
    lines: [{ accepted: '800' }],
    receivedOn: '2026-12-05',
    receivedAt: new Date('2026-12-05T10:00:00Z'),
  })
  const tunde = await createMember(tx, w.org, { role: 'finance', name: 'Tunde Bakare' })
  const client = (user: TestUser = tunde.user) => clientAs(tx, user, { storage }).client
  const ctx = (user: TestUser = tunde.user) => contextFor(tx, user, w.org, storage)
  const invoiceFile = (by: TestUser = tunde.user) =>
    createReadyFile(tx, w.org, {
      uploadedBy: by,
      storage,
      purpose: 'vendor_invoice',
      originalName: 'BUA-INV-55821.pdf',
    })

  /** 2,000 bags at ₦9,800 + 7.5% VAT, typed as the invoice says. */
  const poBill = (more: Partial<BillInput> = {}, line: Partial<BillLineInput> = {}): BillInput => ({
    entityId: w.victoria.id,
    vendorId: bua.id,
    purchaseOrderId: po.id,
    invoiceNumber: 'BUA-INV-55821',
    invoiceDate: INVOICE_DATE,
    billDate: INVOICE_DATE,
    dueDate: DUE,
    invoiceTotal: '21070000.00',
    invoiceFileId: null,
    lines: [
      {
        kind: 'po',
        purchaseOrderLineId: poLine.id,
        quantity: '2000',
        rate: '9800',
        vat: 'standard',
        whtCategory: 'supply_goods',
        ...line,
      } as BillLineInput,
    ],
    ...more,
  })

  const billRow = async (id: string) => {
    const [row] = await tx
      .select()
      .from(vendorBills)
      .where(and(eq(vendorBills.organizationId, w.org.id), eq(vendorBills.id, id)))
    if (!row) throw new Error('no bill')
    return row
  }

  const takes = async (billId: string) => {
    const result = await tx.execute<{ reference: string; quantity: string }>(sql`
      select g.reference, t.quantity::text from vendor_bill_receipt_lines t
      join goods_receipts g on g.organization_id = t.organization_id and g.id = t.goods_receipt_id
      where t.organization_id = ${w.org.id} and t.bill_id = ${billId}
      order by g.received_on`)
    return result.rows
  }

  /**
   * Suppliers' invoices unpaid at the start, as the openings type them (slice 3 Q5): one credit
   * on 2110 Accrued expenses with no contact, against opening balance equity.
   */
  const oldBooksOpening = async (amount: string) =>
    writeEntry(tx, w.org, {
      entityId: w.victoria.id,
      entryDate: START,
      sourceType: 'opening_balance',
      event: 'posted',
      lines: [dr(await w.accountId('3200'), amount), cr(await w.accountId('2110'), amount)],
    })

  return {
    ...w,
    storage,
    oldBooksOpening,
    bua,
    roofer,
    po,
    poLine,
    grn1,
    grn2,
    tunde,
    client,
    ctx,
    invoiceFile,
    poBill,
    billRow,
    takes,
  }
}
export type BillsWorld = Awaited<ReturnType<typeof billsWorld>>
