import { SMALL_COMPANY_ONLY_MESSAGE, updateVendorTaxInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { voidAsTunde } from './bills.approve.test-world'
import { PAID_ON, payAs, payInput, payWorld, TOTAL, whtRows } from './bills.pay.test-world'
import { payBill } from './pay'
import { updateVendorTax } from './vendor-tax'

// What `pay` refuses (Finance slice 9 plan §2 rules 1–13) and the small-company exemptions as
// stored on a real payment (decision 0083). Every refusal writes nothing.

const T = { timeout: 120_000 }

const payments = async (tx: Parameters<Parameters<typeof withRollback>[0]>[0], org: string) =>
  (
    await tx.execute<{ n: number }>(sql`select count(*)::int as n from bill_payments
      where organization_id = ${org}`)
  ).rows[0]?.n

describe('pay refuses', () => {
  it('a draft or void bill, too much, a day outside the bill and the books, a stale sheet', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const pay = w.client().finance.bills.pay
      const draft = await w.client().finance.bills.create(
        w.poBill({
          purchaseOrderId: null,
          invoiceNumber: 'BUA-2',
          invoiceTotal: '1000.00',
          lines: [
            {
              kind: 'account',
              accountId: await w.accountId('6100'),
              description: 'Billboards',
              amount: '1000.00',
              vat: 'none',
              noVatReason: 'Exempt supply',
              whtCategory: 'other_services',
            },
          ],
        }),
      )
      await expect(pay(await payInput(w, draft.id, '100.00'))).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'bill_not_payable' },
      })
      await expect(pay(await payInput(w, w.billId, '21070000.01'))).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'over_outstanding' },
        message: 'Only ₦21,070,000.00 is left to pay on BILL-0001.',
      })
      await expect(
        pay({ ...(await payInput(w, w.billId, '1.00')), settle: '0.00' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(
        pay(await payInput(w, w.billId, '100.00', { paidOn: '2026-12-09' })),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'paid_before_bill' } })
      await expect(
        payBill(
          await w.ctx(),
          await payInput(w, w.billId, '100.00', { paidOn: '2026-12-21' }),
          PAID_ON,
        ),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'date_in_future' } })
      const old = await payInput(w, w.billId, '100.00')
      await payAs(tx, w, await payInput(w, w.billId, '100.00'))
      await expect(pay(old)).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
      await expect(
        pay(await payInput(w, w.billId, '100.00', { collectionAccountId: w.access })),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_unavailable' } })
      await tx.execute(sql`set local session_replication_role = replica`)
      // December locked (a month end, as closing writes it).
      await tx.execute(sql`update books_settings set locked_through = '2026-12-31'
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(pay(await payInput(w, w.billId, '100.00'))).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
      })
      expect(await payments(tx, w.org.id)).toBe(1)
    }),
  )

  it('a key used for a different payment', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const first = await payInput(w, w.billId, '100.00')
      await payAs(tx, w, first)
      const again = await payInput(w, w.billId, '200.00', { requestKey: first.requestKey })
      await expect(w.client().finance.bills.pay(again)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'request_key_reused' },
      })
    }),
  )

  it('while a void waits for approval, and once the bill is void', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const row = await w.billRow(w.billId)
      const asked = await w
        .client()
        .finance.bills.void({ id: w.billId, version: row.version, reason: 'Wrong PO entirely.' })
      const requestId = asked.bill.voidWaiting?.requestId
      expect(requestId).toBeDefined()
      expect(asked.bill.can.pay).toBe(false)
      const start = await w.client().finance.bills.payStart({ billId: w.billId })
      expect(start.blocked).toMatchObject({ reason: 'void_pending', requestId })
      await expect(
        w.client().finance.bills.pay(await payInput(w, w.billId, '100.00')),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'void_pending' } })

      const w2 = await payWorld(tx)
      await voidAsTunde(w2, tx, w2.billId, 'Wrong PO entirely.')
      await expect(
        w2.client().finance.bills.pay(await payInput(w2, w2.billId, '100.00')),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'bill_void' } })
      expect(await payments(tx, w2.org.id)).toBe(0)
    }),
  )

  it('with no WHT rule on the paid-on day: never 0%', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update statutory_rules set effective_from = '2027-06-01'
        where code = 'wht.supply_goods.resident'`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const preview = await w.client().finance.bills.payPreview({
        billId: w.billId,
        version: (await w.billRow(w.billId)).version,
        settle: TOTAL,
        paidOn: PAID_ON,
      })
      expect(preview.refusal).toMatchObject({ reason: 'wht_rule_missing' })
      expect(preview.lines[0]).toMatchObject({ rate: null })
      await expect(
        w.client().finance.bills.pay(await payInput(w, w.billId, TOTAL)),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'wht_rule_missing' } })
      expect(await payments(tx, w.org.id)).toBe(0)
    }),
  )
})

describe('the small-company exemptions on a payment (decision 0083)', () => {
  it(
    'a small paying company: December’s first ₦2m to BUA is exempt, the crossing one is not',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await payWorld(tx)
        const owner = w.client(w.org.owner).accounting.books
        const victoria = await owner.get({ entityId: w.victoria.id })
        const ticked = await owner.update({
          entityId: w.victoria.id,
          version: victoria.version,
          whtSmallCompany: true,
        })
        expect(ticked.whtSmallCompany).toBe(true)
        const first = await payAs(tx, w, await payInput(w, w.billId, '1000000.00'))
        expect(await whtRows(tx, w.org.id, first.paymentId)).toEqual([
          expect.objectContaining({ base: '930232.56', amount: '0.00', exemption: 'small_payer' }),
        ])
        const second = await payAs(tx, w, await payInput(w, w.billId, '1500000.00'))
        // ₦930,232.56 + ₦1,395,348.84 passes ₦2,000,000.00: this one keeps WHT in full.
        expect(await whtRows(tx, w.org.id, second.paymentId)).toEqual([
          expect.objectContaining({ base: '1395348.84', amount: '27906.98', exemption: null }),
        ])
        const stored = await tx.execute<{ small: boolean; before: string; rule: boolean }>(sql`
        select payer_small_company as small, month_before::text as before,
          small_limit_rule_id is not null as rule
        from bill_payments where id = ${second.paymentId}`)
        expect(stored.rows[0]).toEqual({ small: true, before: '930232.56', rule: true })
      }),
  )

  it('a declared small supplier with a TIN: no WHT from 1 Jan 2027', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const tax = await w.client().finance.vendorTax.get({ vendorId: w.bua.id })
      await w.client().finance.vendorTax.update({
        vendorId: w.bua.id,
        version: tax.version,
        resident: true,
        state: null,
        smallBusiness: true,
        smallCompanyDeclaredOn: '2026-12-01',
        taxId: { action: 'keep' },
      })
      const out = await payAs(
        tx,
        w,
        await payInput(w, w.billId, TOTAL, { paidOn: '2027-01-02' }),
        '2027-01-02',
      )
      expect(out.notice).toBe('BILL-0001 paid · no WHT kept back')
      expect(await whtRows(tx, w.org.id, out.paymentId)).toEqual([
        expect.objectContaining({
          amount: '0.00',
          multiplier: '0.0000',
          multiplier_rule: true,
          exemption: 'small_supplier',
        }),
      ])
      await settle(tx)
    }),
  )

  it('not on a payment dated before the declaration: that one keeps WHT', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const tax = await w.client().finance.vendorTax.get({ vendorId: w.bua.id })
      await updateVendorTax(
        await w.ctx(),
        updateVendorTaxInput.parse({
          vendorId: w.bua.id,
          version: tax.version,
          resident: true,
          state: null,
          smallBusiness: true,
          smallCompanyDeclaredOn: '2027-01-03',
          taxId: { action: 'keep' },
        }),
        '2027-01-03',
      )
      const out = await payAs(
        tx,
        w,
        await payInput(w, w.billId, TOTAL, { paidOn: '2027-01-02' }),
        '2027-01-03',
      )
      expect(out.notice).toBe(
        'BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS, due 21 Feb 2027',
      )
      expect(await whtRows(tx, w.org.id, out.paymentId)).toEqual([
        expect.objectContaining({ amount: '392000.00', exemption: null, multiplier_rule: false }),
      ])
      const stored = await tx.execute<{ declared: boolean }>(sql`
        select payee_small_declared as declared from bill_payments where id = ${out.paymentId}`)
      expect(stored.rows[0]?.declared).toBe(false)
    }),
  )
})

describe('a person is never a small company (decision 0083)', () => {
  it('vendor tax details refuse the tick for an individual', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const tax = await w.client().finance.vendorTax.get({ vendorId: w.roofer.id })
      await expect(
        w.client().finance.vendorTax.update({
          vendorId: w.roofer.id,
          version: tax.version,
          resident: true,
          state: 'Lagos',
          smallBusiness: true,
          smallCompanyDeclaredOn: '2026-12-01',
          taxId: { action: 'keep' },
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'small_company_only' },
        message: SMALL_COMPANY_ONLY_MESSAGE,
      })
    }),
  )
})
