import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { sentAndApproved } from './bills.approve.test-world'
import {
  PAID_ON,
  payAs,
  payInput,
  paymentEntry,
  payWorld,
  TOTAL,
  whtRows,
} from './bills.pay.test-world'

// Paying a bill (Finance slice 9 plan §2, §5, §11): the golden payment of BILL-0001 in full at
// 2%, a part payment kept in proportion to the kobo with the last taking exactly what is left, no
// TIN doubled, a person's state, and the bill page and list after. Rates are 0108's seeded rows.

const T = { timeout: 120_000 }

describe('paying BILL-0001 in full', () => {
  it('keeps back 2% for the NRS, sends the rest from Wema and posts one balanced entry', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const start = await w.client().finance.bills.payStart({ billId: w.billId })
      expect(start).toMatchObject({
        total: TOTAL,
        paid: '0.00',
        outstanding: TOTAL,
        billDate: '2026-12-10',
        firstOpenDay: '2026-12-10',
        blocked: null,
      })
      expect(start.accounts).toEqual([
        expect.objectContaining({ id: w.wema, label: 'Wema Bank ··6789' }),
      ])
      const preview = await w.client().finance.bills.payPreview({
        billId: w.billId,
        version: start.version,
        settle: TOTAL,
        paidOn: PAID_ON,
      })
      expect(preview).toMatchObject({
        settlesRest: true,
        wht: '392000.00',
        bank: '20678000.00',
        verified: false,
        refusal: null,
      })
      expect(preview.lines).toEqual([
        expect.objectContaining({
          base: '19600000.00',
          rate: '2.0000',
          doubled: false,
          amount: '392000.00',
          authority: { kind: 'nrs', state: null, label: 'NRS' },
          exemption: null,
        }),
      ])

      const input = await payInput(w, w.billId, TOTAL, { bankReference: '0045219877' })
      const out = await w.client().finance.bills.pay(input)
      await settle(tx)
      expect(out.notice).toBe(
        'BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS, due 21 Jan 2027',
      )
      expect(out.bill).toMatchObject({ status: 'paid', paid: TOTAL, outstanding: '0.00' })
      expect(out.bill.can.pay).toBe(false)
      expect(out.bill.whtPreview).toBeNull()
      const [payment] = out.bill.payments
      expect(payment).toMatchObject({
        id: out.paymentId,
        paidOn: PAID_ON,
        account: 'Wema Bank ··6789',
        reference: '0045219877',
        settled: TOTAL,
        wht: '392000.00',
        bank: '20678000.00',
        recordedBy: 'Tunde Bakare',
        reversal: null,
      })
      expect(payment?.entry?.number).toMatch(/^JE-/)

      const lines = await paymentEntry(tx, w.org.id, out.paymentId)
      expect(lines.map((l) => [l.code, l.debit, l.credit, l.contact])).toEqual([
        ['2100', '21070000.00', '0.00', w.bua.id],
        [expect.stringMatching(/-/), '0.00', '20678000.00', null],
        ['2310', '0.00', '392000.00', w.bua.id],
      ])
      expect(lines[1]?.bank).toBe(w.wema)
      expect(lines[1]?.memo).toBe('0045219877')
      expect(lines[2]?.memo).toBe('WHT 2% · supply of goods')
      expect(lines[0]).toMatchObject({
        entry_date: PAID_ON,
        entity_id: w.victoria.id,
        description: 'Payment on BILL-0001 · BUA Distributors Ltd · ref 0045219877',
      })

      // The audit row names the rule and the amounts, never the TIN.
      const audit = await tx.execute<{ metadata: Record<string, unknown> }>(sql`
        select metadata from audit_events where organization_id = ${w.org.id}
          and action = 'finance.bill_payment.recorded'`)
      expect(audit.rows).toHaveLength(1)
      expect(audit.rows[0]?.metadata).toMatchObject({ settled: TOTAL, wht: '392000.00' })
      expect(JSON.stringify(audit.rows[0])).not.toContain('20417765')

      const list = await w.client().finance.bills.list({ chip: 'paid' })
      expect(list.items).toEqual([expect.objectContaining({ id: w.billId, outstanding: '0.00' })])

      // The same key again gives back the same payment and writes nothing more.
      const again = await w.client().finance.bills.pay(input)
      expect(again.paymentId).toBe(out.paymentId)
      expect(again.notice).toBe(out.notice)
      const n = await tx.execute<{ n: number }>(sql`select count(*)::int as n from bill_payments
        where organization_id = ${w.org.id}`)
      expect(n.rows[0]?.n).toBe(1)
    }),
  )
})

describe('part payments', () => {
  it('keep WHT in proportion to the kobo; the last takes exactly what is left', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const first = await payAs(tx, w, await payInput(w, w.billId, '10000000.00'))
      expect(first.notice).toBe('BILL-0001 part paid · ₦11,070,000.00 left')
      expect(first.bill).toMatchObject({ status: 'part_paid', outstanding: '11070000.00' })
      expect(first.bill.can.pay).toBe(true)
      // 19,600,000 × 10,000,000 / 21,070,000 = 9,302,325.581… → 9,302,325.58; 2% half up.
      expect(await whtRows(tx, w.org.id, first.paymentId)).toEqual([
        expect.objectContaining({ base: '9302325.58', amount: '186046.51' }),
      ])
      expect(first.bill.payments[0]).toMatchObject({ wht: '186046.51', bank: '9813953.49' })
      // The bill page's preview is now of what is left.
      expect(first.bill.whtPreview?.total).toBe('205953.49')

      const rest = await payAs(tx, w, await payInput(w, w.billId, '11070000.00'))
      expect(rest.bill).toMatchObject({ status: 'paid', outstanding: '0.00' })
      expect(await whtRows(tx, w.org.id, rest.paymentId)).toEqual([
        expect.objectContaining({ base: '10297674.42', amount: '205953.49' }),
      ])
      const sums = await tx.execute<{ base: string; wht: string }>(sql`
        select sum(base)::text as base, sum(amount)::text as wht from bill_payment_wht
        where organization_id = ${w.org.id} and bill_id = ${w.billId}`)
      expect(sums.rows[0]).toEqual({ base: '19600000.00', wht: '392000.00' })
      expect(rest.bill.payments.map((p) => p.settled)).toEqual(['10000000.00', '11070000.00'])
    }),
  )
})

describe('no TIN and a person', () => {
  it('without a TIN doubles the rate and says so on the line', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { tin: false })
      const out = await payAs(tx, w, await payInput(w, w.billId, TOTAL))
      expect(out.bill.payments[0]).toMatchObject({ wht: '784000.00', bank: '20286000.00' })
      expect(out.bill.payments[0]?.whtLines[0]).toMatchObject({ rate: '4.0000', doubled: true })
      const lines = await paymentEntry(tx, w.org.id, out.paymentId)
      expect(lines[2]?.memo).toBe('WHT 4% · supply of goods · no TIN, doubled')
      expect(await whtRows(tx, w.org.id, out.paymentId)).toEqual([
        expect.objectContaining({ rate: '2.0000', multiplier: '2.0000', multiplier_rule: true }),
      ])
    }),
  )

  it('a resident person’s WHT goes to their state; without one the payment is refused', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const account = await w.accountId('6100')
      const { id } = await sentAndApproved(
        w,
        tx,
        w.poBill({
          vendorId: w.roofer.id,
          purchaseOrderId: null,
          invoiceNumber: 'ADE-001',
          invoiceTotal: '1000000.00',
          lines: [
            {
              kind: 'account',
              accountId: account,
              description: 'Roof repairs, Block A',
              amount: '1000000.00',
              vat: 'none',
              noVatReason: 'Not VAT registered',
              whtCategory: 'building_construction',
            },
          ],
        }),
      )
      await expect(
        w.client().finance.bills.pay(await payInput(w, id, '1000000.00')),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'wht_state_missing' } })
      await tx.execute(sql`update vendor_profiles set tax_state = 'Ogun'
        where organization_id = ${w.org.id} and contact_id = ${w.roofer.id}`)
      const out = await payAs(tx, w, await payInput(w, id, '1000000.00'))
      expect(out.notice).toBe(
        'BILL-0002 paid · ₦40,000.00 WHT kept back for the Ogun State IRS, due 30 Jan 2027',
      )
      const lines = await paymentEntry(tx, w.org.id, out.paymentId)
      expect(lines.map((l) => [l.code, l.debit, l.credit])).toEqual([
        ['2100', '1000000.00', '0.00'],
        [expect.stringMatching(/-/), '0.00', '960000.00'],
        ['2315', '0.00', '40000.00'],
      ])
      expect(lines[2]?.memo).toBe('WHT 4% · building construction · Ogun · no TIN, doubled')
      expect(await whtRows(tx, w.org.id, out.paymentId)).toEqual([
        expect.objectContaining({ authority: 'state', state: 'Ogun' }),
      ])
    }),
  )
})
