import { billPayPreviewInput, voidBillInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { financeOverview } from '../overview.service'
import { sentAndApproved } from './bills.approve.test-world'
import {
  PAID_ON,
  type PayWorld,
  payAs,
  payInput,
  paymentEntry,
  payWorld,
  TOTAL,
  whtRows,
} from './bills.pay.test-world'
import { payBill } from './pay'
import { payPreview } from './pay-read'
import { voidBill } from './void'

// Gaps in the bill payment tests (Finance slice 9 plan §2, §9): odd kobo over three payments and
// several lines, a None line, the year end against the small-payer limit, no TIN beside a declared
// small supplier, a member of another company, and a void asked, refused and allowed around a
// payment. Every payment names its own "today", never the real clock.

const T = { timeout: 120_000 }

type Category = 'supply_goods' | 'professional_services' | 'none'

/** An approved bill to BUA with no PO, one account line per [amount, category]. */
async function accountBill(
  tx: DbOrTx,
  w: PayWorld,
  p: { number: string; total: string; lines: [string, Category][]; vendorId?: string },
) {
  const accountId = await w.accountId('6100')
  const { id } = await sentAndApproved(
    w,
    tx,
    w.poBill({
      vendorId: p.vendorId ?? w.bua.id,
      purchaseOrderId: null,
      invoiceNumber: p.number,
      invoiceTotal: p.total,
      lines: p.lines.map(([amount, whtCategory], i) => ({
        kind: 'account' as const,
        accountId,
        description: `Work ${i + 1}`,
        amount,
        ...(whtCategory === 'none' || p.vendorId
          ? { vat: 'none' as const, noVatReason: 'Exempt supply' }
          : { vat: 'standard' as const }),
        whtCategory,
      })),
    }),
  )
  return id
}

/** `payPreview` for what `pay` is about to be sent, on `day`. */
async function previewFor(w: PayWorld, billId: string, settle: string, day: string) {
  const { version } = await w.billRow(billId)
  return payPreview(
    await w.ctx(),
    billPayPreviewInput.parse({ billId, version, settle, paidOn: day }),
    day,
  )
}

const tickSmallCompany = (tx: DbOrTx, w: PayWorld) =>
  tx.execute(sql`update books_settings set wht_small_company = true
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)

const declareSmall = (tx: DbOrTx, w: PayWorld) =>
  tx.execute(sql`update vendor_profiles
    set small_business = true, small_company_declared_on = '2026-12-01'
    where organization_id = ${w.org.id} and contact_id = ${w.bua.id}`)

describe('three part payments with odd kobo across three lines', () => {
  it('previews each to the kobo, adds back to every line and clears 2100', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const billId = await accountBill(tx, w, {
        number: 'KOBO-1',
        total: '1533333.34',
        lines: [
          ['1000000.00', 'supply_goods'],
          ['333333.33', 'professional_services'],
          ['100000.01', 'none'],
        ],
      })
      const bases = [
        ['333333.33', '111111.11', '33333.34'],
        ['333333.33', '111111.11', '33333.34'],
        ['333333.34', '111111.11', '33333.33'],
      ]
      const settles = ['511111.11', '511111.11', '511111.12']
      const banks = ['498888.88', '498888.88', '498888.89']
      const statuses = ['part_paid', 'part_paid', 'paid']
      for (const [i, settle] of settles.entries()) {
        const preview = await previewFor(w, billId, settle, PAID_ON)
        const out = await payAs(tx, w, await payInput(w, billId, settle))
        const paid = out.bill.payments.find((x) => x.id === out.paymentId)
        expect(paid).toMatchObject({ wht: '12222.23', bank: banks[i], settled: settle })
        expect({ wht: preview.wht, bank: preview.bank }).toEqual({
          wht: paid?.wht,
          bank: paid?.bank,
        })
        expect(preview.lines).toEqual(paid?.whtLines)
        expect(out.bill.status).toBe(statuses[i])
        const rows = await whtRows(tx, w.org.id, out.paymentId)
        expect(rows.map((r) => r.base)).toEqual(bases[i])
        expect(rows.map((r) => r.amount)).toEqual(['6666.67', '5555.56', '0.00'])
        expect(rows[2]).toMatchObject({ exemption: 'none_category', authority: null })
        const entry = await paymentEntry(tx, w.org.id, out.paymentId)
        expect(entry.map((l) => [l.debit, l.credit])).toEqual([
          [settle, '0.00'],
          ['0.00', banks[i]],
          ['0.00', '6666.67'],
          ['0.00', '5555.56'],
        ])
      }
      const sums = await tx.execute<{ base: string }>(sql`
        select sum(base)::text as base from bill_payment_wht
        where organization_id = ${w.org.id} and bill_id = ${billId}
        group by position order by position`)
      expect(sums.rows.map((r) => r.base)).toEqual(['1000000.00', '333333.33', '100000.01'])
    }),
  )
})

describe('a bill with only None lines', () => {
  it('keeps nothing back, asks no TIN and credits only the bank', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { tin: false })
      const billId = await accountBill(tx, w, {
        number: 'NONE-1',
        total: '1000.01',
        lines: [['1000.01', 'none']],
      })
      const preview = await previewFor(w, billId, '1000.01', PAID_ON)
      expect(preview).toMatchObject({ wht: '0.00', bank: '1000.01', notes: [], refusal: null })
      const out = await payAs(tx, w, await payInput(w, billId, '1000.01'))
      expect(out.notice).toBe('BILL-0002 paid · no WHT kept back')
      const entry = await paymentEntry(tx, w.org.id, out.paymentId)
      expect(entry.map((l) => [l.debit, l.credit])).toEqual([
        ['1000.01', '0.00'],
        ['0.00', '1000.01'],
      ])
    }),
  )
})

describe('the year end against the small-payer limit', () => {
  it('₦5m of work keeps WHT on 31 Dec 2026 and none on 1 Jan 2027', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await tickSmallCompany(tx, w)
      // ₦5,375,000.00 with VAT is a base of exactly ₦5,000,000.00.
      const pay = async (day: string) =>
        payAs(tx, w, await payInput(w, w.billId, '5375000.00', { paidOn: day }), day)
      const old = await pay('2026-12-31')
      expect(await whtRows(tx, w.org.id, old.paymentId)).toEqual([
        expect.objectContaining({ base: '5000000.00', amount: '100000.00', exemption: null }),
      ])
      const fresh = await pay('2027-01-01')
      expect(await whtRows(tx, w.org.id, fresh.paymentId)).toEqual([
        expect.objectContaining({ amount: '0.00', exemption: 'small_payer' }),
      ])
      const stored = await tx.execute<{ before: string; limit: string }>(sql`
        select p.month_before::text as before, r.value::text as "limit" from bill_payments p
        join statutory_rules r on r.id = p.small_limit_rule_id
        where p.organization_id = ${w.org.id} order by p.paid_on`)
      expect(stored.rows).toEqual([
        { before: '0.00', limit: '2000000.0000' },
        // December's ₦5,000,000.00 doesn't count in January.
        { before: '0.00', limit: '8000000.0000' },
      ])
    }),
  )

  it('after the crossing payment the month keeps WHT, and the next month starts again', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await tickSmallCompany(tx, w)
      const pay = async (settle: string, day = PAID_ON) => {
        const out = await payAs(tx, w, await payInput(w, w.billId, settle, { paidOn: day }), day)
        const [row] = await whtRows(tx, w.org.id, out.paymentId)
        return [row?.base, row?.amount, row?.exemption]
      }
      expect(await pay('1612500.00')).toEqual(['1500000.00', '0.00', 'small_payer'])
      expect(await pay('1075000.00')).toEqual(['1000000.00', '20000.00', null])
      // ₦100 would have been inside the limit alone: the month is already past it.
      expect(await pay('107.50')).toEqual(['100.00', '2.00', null])
      expect(await pay('1075000.00', '2027-01-01')).toEqual(['1000000.00', '0.00', 'small_payer'])
    }),
  )

  it('payments to another vendor don’t count towards this vendor’s month', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await tickSmallCompany(tx, w)
      const other = await accountBill(tx, w, {
        number: 'ADE-1',
        total: '1900000.00',
        vendorId: w.roofer.id,
        lines: [['1900000.00', 'supply_goods']],
      })
      await tx.execute(sql`update vendor_profiles set tax_state = 'Ogun'
        where organization_id = ${w.org.id} and contact_id = ${w.roofer.id}`)
      await payAs(tx, w, await payInput(w, other, '1900000.00'))
      const out = await payAs(tx, w, await payInput(w, w.billId, '2150000.00'))
      expect(await whtRows(tx, w.org.id, out.paymentId)).toEqual([
        expect.objectContaining({ base: '2000000.00', exemption: 'small_payer' }),
      ])
    }),
  )
})

describe('no TIN beside a declared small supplier and a small paying company', () => {
  it('neither exempts: the rate is doubled in 2027, preview and payment alike', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { tin: false })
      await declareSmall(tx, w)
      await tickSmallCompany(tx, w)
      const day = '2027-01-02'
      const preview = await previewFor(w, w.billId, '107500.00', day)
      expect(preview).toMatchObject({ wht: '4000.00', bank: '103500.00', refusal: null })
      expect(preview.notes).toHaveLength(1)
      const out = await payAs(tx, w, await payInput(w, w.billId, '107500.00', { paidOn: day }), day)
      expect(await whtRows(tx, w.org.id, out.paymentId)).toEqual([
        expect.objectContaining({ multiplier: '2.0000', amount: '4000.00', exemption: null }),
      ])
    }),
  )
})

describe('the bill page’s preview', () => {
  it('matches payPreview for all that is left after a part payment', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { tin: false })
      const out = await payAs(tx, w, await payInput(w, w.billId, '7000000.01'))
      const preview = await previewFor(w, w.billId, '14069999.99', PAID_ON)
      expect(out.bill.outstanding).toBe('14069999.99')
      expect(out.bill.whtPreview?.total).toBe(preview.wht)
      expect(out.bill.whtPreview?.lines.map((l) => [l.rate, l.amount])).toEqual(
        preview.lines.map((l) => [l.rate, l.amount]),
      )
    }),
  )
})

describe('a member limited to another company', () => {
  it('finds no bill to start, preview or pay, even replaying a used key', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const used = await payInput(w, w.billId, '1000.00')
      await payAs(tx, w, used)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const bills = w.client(kemi.user).finance.bills
      const { version } = await w.billRow(w.billId)
      const notFound = { code: 'NOT_FOUND' }
      await expect(bills.payStart({ billId: w.billId })).rejects.toMatchObject(notFound)
      await expect(
        bills.payPreview({ billId: w.billId, version, settle: '1.00', paidOn: PAID_ON }),
      ).rejects.toMatchObject(notFound)
      await expect(bills.pay(await payInput(w, w.billId, '1.00'))).rejects.toMatchObject(notFound)
      await expect(bills.pay(used)).rejects.toMatchObject(notFound)
      const n = await tx.execute<{ n: number }>(sql`select count(*)::int as n from bill_payments
        where organization_id = ${w.org.id}`)
      expect(n.rows[0]?.n).toBe(1)
    }),
  )

  it('and one limited to the bill’s company pays it', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const ngozi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.victoria.id] })
      const out = await payAs(tx, w, await payInput(w, w.billId, TOTAL), PAID_ON, ngozi.user)
      expect(out.bill.status).toBe('paid')
    }),
  )
})

describe('a void and a payment', () => {
  it('a part-paid bill can’t be voided', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await payAs(tx, w, await payInput(w, w.billId, '100.00'))
      const { version } = await w.billRow(w.billId)
      await expect(
        voidBill(
          await w.ctx(),
          voidBillInput.parse({ id: w.billId, version, reason: 'Recorded twice.' }),
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'bill_paid' } })
    }),
  )

  it('once the void is rejected the bill is paid as before', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const { version } = await w.billRow(w.billId)
      const asked = await w
        .client()
        .finance.bills.void({ id: w.billId, version, reason: 'Recorded twice.' })
      await decide(
        await w.ctx(w.org.owner),
        {
          requestId: asked.bill.voidWaiting?.requestId ?? '',
          decision: 'reject',
          comment: 'It is right.',
        },
        approvalPlugins(),
      )
      const out = await payAs(tx, w, await payInput(w, w.billId, TOTAL))
      expect(out.bill.status).toBe('paid')
    }),
  )
})

describe('the paid-on day', () => {
  it('may be the bill date itself, and today', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const day = '2026-12-10'
      const out = await payBill(
        await w.ctx(),
        await payInput(w, w.billId, TOTAL, { paidOn: day }),
        day,
      )
      expect(out.bill.payments[0]?.paidOn).toBe(day)
    }),
  )

  it('after month end, the close still counts the bill as open on 31 Dec', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await payAs(tx, w, await payInput(w, w.billId, TOTAL, { paidOn: '2027-01-01' }), '2027-01-01')
      const owner = await w.ctx(w.org.owner)
      for (const through of ['2026-12-31', '2027-01-31']) {
        const list = await closeChecklistOf(owner, { entityId: w.victoria.id, through })
        expect(list.items.find((i) => i.key === 'trade_payables')).toMatchObject({
          state: 'done',
          count: 0,
        })
      }
    }),
  )
})

describe('You owe after a part payment', () => {
  it('counts only what is left of the bill', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await payAs(tx, w, await payInput(w, w.billId, '10000000.00'))
      const owner = await w.ctx(w.org.owner)
      // Due 9 Jan 2027, read the day after: overdue.
      expect((await financeOverview(owner, {}, '2027-01-10')).youOwe).toMatchObject({
        amountNgn: '11070000.00',
        overdue: { amountNgn: '11070000.00', count: 1 },
      })
    }),
  )
})
