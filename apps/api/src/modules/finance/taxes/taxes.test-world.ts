import { type RemitInput, remitInput, type WhtCategory } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { settle } from '@/modules/ledger/ledger.test-world'
import { createVendor, type TestUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { sentAndApproved } from '../bills/bills.approve.test-world'
import {
  PAID_ON,
  type PayWorld,
  payAs,
  payInput,
  payWorld,
  TOTAL,
} from '../bills/bills.pay.test-world'
import { recordRemittance } from './remit'

// The Taxes tests' world (Finance slice 10 plan §1, §9): Victoria Gardens Dev. Ltd paid on 20 Dec
// 2026 BILL-0001 to BUA in full (₦392,000.00 WHT to the NRS), BILL-0002 to Lagos Roofing Co.
// (₦25,000,000.00 building construction at 2%: ₦500,000.00 to the NRS) and, with `ade`, BILL-0003
// to Ade Okafor, resident in Ogun with Tax ID ••••4821 (₦2,000,000.00 at 2%: ₦40,000.00 to the
// Ogun State IRS). December's NRS WHT is ₦892,000.00 over two payments, due 21 Jan 2027 under
// 0115's unverified rows.

export const DEC = '2026-12'
export const REMIT_ON = '2027-01-15'
export const NRS_REF = 'NRS-WHT-2027-01-0048817'
export const ADE_TAX_ID = '7391-0026-04821'
let keys = 0

/** An approved bill on 6100 for `vendorId`, one line per amount, no VAT. */
export async function accountBill(
  tx: DbOrTx,
  w: PayWorld,
  p: { number: string; total: string; vendorId: string; category?: WhtCategory },
) {
  const accountId = await w.accountId('6100')
  const { id } = await sentAndApproved(
    w,
    tx,
    w.poBill({
      vendorId: p.vendorId,
      purchaseOrderId: null,
      invoiceNumber: p.number,
      invoiceTotal: p.total,
      lines: [
        {
          kind: 'account' as const,
          accountId,
          description: 'Roofing, Block A',
          amount: p.total,
          vat: 'none' as const,
          noVatReason: 'Not VAT registered',
          whtCategory: p.category ?? 'building_construction',
        },
      ],
    }),
  )
  return id
}

export async function taxesWorld(tx: DbOrTx, o: { ade?: boolean; paidOn?: string } = {}) {
  const w = await payWorld(tx)
  const paidOn = o.paidOn ?? PAID_ON
  const bua = await payAs(tx, w, await payInput(w, w.billId, TOTAL, { paidOn }), paidOn)
  const roofing = await createVendor(tx, w.org, {
    name: 'Lagos Roofing Co.',
    roles: ['vendor', 'contractor'],
    trades: ['roofing'],
    tin: '31298845-0001',
    vatRegistered: false,
  })
  const roofBill = await accountBill(tx, w, {
    number: 'LRC-2026-118',
    total: '25000000.00',
    vendorId: roofing.id,
  })
  const roof = await payAs(tx, w, await payInput(w, roofBill, '25000000.00', { paidOn }), paidOn)
  let ade: { billId: string; paymentId: string } | null = null
  if (o.ade) {
    const tax = clientAs(tx, w.org.owner).client.finance.vendorTax
    const now = await tax.get({ vendorId: w.roofer.id })
    await tax.update({
      vendorId: w.roofer.id,
      version: now.version,
      resident: true,
      state: 'Ogun',
      smallBusiness: false,
      taxId: { action: 'set', form: 'tax_id', number: ADE_TAX_ID },
    })
    const billId = await accountBill(tx, w, {
      number: 'ADE-001',
      total: '2000000.00',
      vendorId: w.roofer.id,
    })
    const out = await payAs(tx, w, await payInput(w, billId, '2000000.00', { paidOn }), paidOn)
    ade = { billId, paymentId: out.paymentId }
  }
  return {
    ...w,
    roofing,
    roofBill,
    buaPayment: bua.paymentId,
    roofPayment: roof.paymentId,
    ade,
  }
}
export type TaxesWorld = Awaited<ReturnType<typeof taxesWorld>>

/** The NRS period of December for Victoria Gardens. */
export const nrsKey = (w: TaxesWorld, month = DEC) => ({
  entityId: w.victoria.id,
  month,
  authority: 'nrs' as const,
  state: null,
})

export const ogunKey = (w: TaxesWorld, month = DEC) => ({
  entityId: w.victoria.id,
  month,
  authority: 'state' as const,
  state: 'Ogun' as const,
})

/** A remittance's input: Wema, REMIT_ON, the NRS reference, the golden ₦892,000.00 over two. */
export function remitIn(
  w: TaxesWorld,
  more: Partial<RemitInput> = {},
): ReturnType<typeof remitInput.parse> {
  keys += 1
  return remitInput.parse({
    ...nrsKey(w),
    requestKey: `0190b000-0000-7000-8000-${String(keys).padStart(12, '0')}`,
    paidOn: REMIT_ON,
    collectionAccountId: w.wema,
    reference: NRS_REF,
    expectedAmount: '892000.00',
    expectedCount: 2,
    ...more,
  })
}

/** Records through the service (so a test names `today`), then runs the commit checks. */
export async function remitAs(
  tx: DbOrTx,
  w: TaxesWorld,
  input: ReturnType<typeof remitInput.parse>,
  today = REMIT_ON,
  user: TestUser = w.tunde.user,
) {
  const out = await recordRemittance(await w.ctx(user), input, today)
  await settle(tx)
  return out
}

/** The remittance's `paid` entry, its lines in order. */
export async function remittanceEntry(tx: DbOrTx, orgId: string, remittanceId: string) {
  const result = await tx.execute<{
    code: string
    debit: string
    credit: string
    contact: string | null
    bank: string | null
    memo: string | null
    entry_date: string
    description: string
    entity_id: string
  }>(sql`
    select a.code, l.debit::text, l.credit::text, l.contact_id as contact,
      l.collection_account_id as bank, l.memo, e.entry_date::text, e.description, e.entity_id
    from journal_entries e
    join journal_lines l on l.organization_id = e.organization_id and l.entry_id = e.id
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where e.organization_id = ${orgId} and e.source_type = 'wht_remittance'
      and e.source_id = ${remittanceId} and e.event = 'paid'
    order by l.position`)
  return result.rows
}

/** The remittance's credit notes, by number. */
export async function creditNotes(tx: DbOrTx, orgId: string, remittanceId: string) {
  const result = await tx.execute<{
    number: number
    vendor_id: string
    payment_id: string
    email_status: string
    snapshot: Record<string, unknown>
  }>(sql`
    select number, vendor_id, payment_id, email_status::text, snapshot
    from wht_credit_notes where organization_id = ${orgId} and remittance_id = ${remittanceId}
    order by number`)
  return result.rows
}
