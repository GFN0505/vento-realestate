import { createHash } from 'node:crypto'
import {
  type BillInput,
  billInput,
  payBillInput,
  sendBillInput,
  updateVendorTaxInput,
  type WhtCategory,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { Db } from '@/db/client'

/*
 * The Taxes e2e world (Finance slice 10), on top of the `bills` fixture with last month left open.
 * Dates follow Lagos today. All on Victoria Gardens Dev. Ltd, all paid from Wema:
 *  - this month (to the NRS): BUA Distributors ₦392,000.00 and Lagos Roofing ₦500,000.00 WHT
 *    (₦892,000.00); to Ogun State IRS: Ade Okafor ₦40,000.00 (Tax ID ••••4821).
 *  - last month (to the NRS): BUA ₦100,000.00 and Ikeja Piling's bill paid in 22 parts, so the
 *    period has 23 payments (two pages) and 23 credit notes once remitted.
 * BUA and Lagos Roofing have email addresses (in `emails`); Ikeja Piling has none.
 */

export type TaxesWorldInput = {
  organizationId: string
  entityId: string
  officer: ServiceContext
  aisha: ServiceContext
  owner: ServiceContext
  vendors: Record<'bua' | 'roofing' | 'piling' | 'ade', string>
  today: string
}

export const ADE_TAX_ID = '7391-0026-04821'
const PARTS = 22

export async function taxesWorld(db: Db, input: TaxesWorldInput) {
  const { organizationId: org, today, vendors, officer, aisha, owner } = input
  const { env } = await import('@/env')
  const { createStorage, incomingKey } = await import('@/storage')
  const storage = createStorage(env)
  const { samplePdf } = await import('@/db/sample-files')
  const schema = await import('@/db/schema')
  const { contacts, files, ledgerAccounts, approvalRequests, collectionAccounts } = schema
  const { createBill } = await import('@/modules/finance/bills/draft')
  const { sendBill } = await import('@/modules/finance/bills/send')
  const { payBill } = await import('@/modules/finance/bills/pay')
  const { readVendorTax, updateVendorTax } = await import('@/modules/finance/bills/vendor-tax')
  const { decide } = await import('@/approvals/engine')
  const { approvalPlugins } = await import('@/approvals/registry')

  const lastPrefix = `${new Date(Date.parse(`${today.slice(0, 8)}01T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 8)}`
  const billedLast = `${lastPrefix}10`
  const paidLast = `${lastPrefix}15`

  const contact = (id: string, set: { tin?: string; email?: string | null }) =>
    db
      .update(contacts)
      .set(set)
      .where(and(eq(contacts.organizationId, org), eq(contacts.id, id)))
  // The dev mailbox is shared by every test, so each world has its own addresses.
  const tag = org.slice(-10)
  const emails = { bua: `bua-${tag}@e2e.test`, roofing: `roofing-${tag}@e2e.test` }
  await contact(vendors.bua, { tin: '20417765-0001', email: emails.bua })
  await contact(vendors.roofing, { tin: '31298845-0001', email: emails.roofing })
  await contact(vendors.piling, { tin: '55120043-0001', email: null })
  const ade = await readVendorTax(aisha, vendors.ade, today)
  await updateVendorTax(
    aisha,
    updateVendorTaxInput.parse({
      vendorId: vendors.ade,
      version: ade.version,
      resident: true,
      state: 'Ogun',
      smallBusiness: false,
      taxId: { action: 'set', form: 'tax_id', number: ADE_TAX_ID },
    }),
    today,
  )

  const [prepaid] = await db
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.organizationId, org), eq(ledgerAccounts.code, '1240')))
  if (!prepaid) throw new Error('No account 1240')
  const wema = (
    await db
      .select({ id: collectionAccounts.id, bank: collectionAccounts.bankName })
      .from(collectionAccounts)
      .where(
        and(
          eq(collectionAccounts.organizationId, org),
          eq(collectionAccounts.entityId, input.entityId),
        ),
      )
  ).find((a) => a.bank !== 'Access Bank')
  if (!wema) throw new Error('No Wema account')

  const invoicePdf = async (name: string) => {
    const bytes = samplePdf(name)
    const [row] = (await db.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
    if (!row) throw new Error('uuidv7() returned nothing')
    const key = incomingKey(org, row.id)
    await storage.putObject(key, bytes, 'application/pdf')
    await db.insert(files).values({
      id: row.id,
      organizationId: org,
      purpose: 'vendor_invoice',
      status: 'ready',
      objectKey: key,
      originalName: `${name}.pdf`,
      declaredType: 'application/pdf',
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      uploadedByUserId: officer.user.id,
      completedAt: new Date(),
    })
    return row.id
  }

  /** An approved one-line bill; returns its id, number, version and total with VAT. */
  const approved = async (
    vendorId: string,
    invoiceNumber: string,
    net: number,
    category: WhtCategory,
    day: string,
  ) => {
    const tax = await readVendorTax(aisha, vendorId, today)
    const gross = (tax.vatRegistered ? net * 1.075 : net).toFixed(2)
    const line = {
      kind: 'account',
      accountId: prepaid.id,
      description: `Works, invoice ${invoiceNumber}`,
      amount: net.toFixed(2),
      vat: tax.vatRegistered ? 'standard' : 'none',
      ...(!tax.vatRegistered && { noVatReason: 'Not VAT registered' }),
      whtCategory: category,
    } as BillInput['lines'][number]
    const bill = await createBill(
      officer,
      billInput.parse({
        entityId: input.entityId,
        vendorId,
        purchaseOrderId: null,
        invoiceNumber,
        invoiceDate: day,
        billDate: day,
        dueDate: today,
        invoiceTotal: gross,
        invoiceFileId: await invoicePdf(invoiceNumber),
        lines: [line],
      }),
    )
    await sendBill(
      officer,
      sendBillInput.parse({ id: bill.id, version: bill.version, reason: 'Checked on site' }),
    )
    let version = bill.version
    for (const who of [aisha, owner]) {
      const [pending] = await db
        .select({ id: approvalRequests.id })
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, org),
            eq(approvalRequests.subjectId, bill.id),
            eq(approvalRequests.status, 'pending'),
          ),
        )
      if (!pending) break
      await decide(who, { requestId: pending.id, decision: 'approve' }, approvalPlugins())
    }
    const { vendorBills } = schema
    const [row] = await db
      .select({ version: vendorBills.version })
      .from(vendorBills)
      .where(eq(vendorBills.id, bill.id))
    version = row?.version ?? version
    return { id: bill.id, number: bill.number, version, total: gross }
  }

  let key = 0
  const pay = async (
    bill: { id: string; version: number },
    settle: string,
    paidOn: string,
  ): Promise<number> => {
    key += 1
    const out = await payBill(
      aisha,
      payBillInput.parse({
        billId: bill.id,
        version: bill.version,
        requestKey: crypto.randomUUID(),
        settle,
        paidOn,
        collectionAccountId: wema.id,
        bankReference: `FT-${key}`,
      }),
      today,
    )
    return out.bill.version
  }

  const oldBua = await approved(vendors.bua, 'BUA-OLD-1', 5_000_000, 'supply_goods', billedLast)
  await pay(oldBua, oldBua.total, paidLast)
  const piling = await approved(
    vendors.piling,
    'IKP-PARTS',
    PARTS * 100_000,
    'other_services',
    billedLast,
  )
  const part = (Number(piling.total) / PARTS).toFixed(2)
  let version = piling.version
  for (let i = 0; i < PARTS; i += 1) {
    version = await pay({ id: piling.id, version }, part, paidLast)
  }

  const bua = await approved(vendors.bua, 'BUA-DEC-1', 19_600_000, 'supply_goods', today)
  await pay(bua, bua.total, today)
  const roofing = await approved(
    vendors.roofing,
    'LRC-DEC-1',
    25_000_000,
    'building_construction',
    today,
  )
  await pay(roofing, roofing.total, today)
  const adeBill = await approved(
    vendors.ade,
    'ADE-DEC-1',
    2_000_000,
    'building_construction',
    today,
  )
  await pay(adeBill, adeBill.total, today)

  return {
    emails,
    thisMonth: today.slice(0, 7),
    lastMonth: paidLast.slice(0, 7),
    paidLast,
    wemaId: wema.id,
    bills: {
      bua: { id: bua.id, number: bua.number },
      roofing: { id: roofing.id, number: roofing.number },
      ade: { id: adeBill.id, number: adeBill.number },
      piling: { id: piling.id, number: piling.number },
      oldBua: { id: oldBua.id, number: oldBua.number },
    },
  }
}
