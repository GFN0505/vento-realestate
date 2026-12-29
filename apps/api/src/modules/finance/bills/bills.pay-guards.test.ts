import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { billPayments } from '@/db/schema'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { withRollback } from '@/test/db'
import { PAID_ON, payAs, payInput, payWorld } from './bills.pay.test-world'

// 0110 and 0111 at the table (Finance slice 9 plan §3): what a forgotten path or a hand-typed
// write can't do, the seeded 2027 rules, and 2100 against open bills less payments.

const T = { timeout: 120_000 }

/** The write in a savepoint with the deferred checks run at once; the constraint that refused. */
async function refusedBy(tx: DbOrTx, write: (sp: DbOrTx) => Promise<unknown>) {
  let constraint: string | null = null
  await tx
    .transaction(async (sp) => {
      await write(sp)
      await sp.execute(sql`set constraints all immediate`)
      throw new Error('undo')
    })
    .catch((e: { cause?: { constraint?: string }; constraint?: string; message?: string }) => {
      if (e.message === 'undo') return
      constraint = e.cause?.constraint ?? e.constraint ?? e.message ?? 'error'
    })
  return constraint
}

describe('the payment guards', () => {
  it('keep payments and their WHT lines append-only', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const out = await payAs(tx, w, await payInput(w, w.billId, '1000.00'))
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`update bill_payments set note = 'x' where id = ${out.paymentId}`),
        ),
      ).toBe('bill_payments_append_only')
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`delete from bill_payment_wht where payment_id = ${out.paymentId}`),
        ),
      ).toBe('bill_payments_append_only')
    }),
  )

  it('refuse a bill marked paid with no payment, and a payment without its lines or entry', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const row = await w.billRow(w.billId)
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`update vendor_bills set status = 'paid', version = version + 1
            where id = ${w.billId}`),
        ),
      ).toBe('vendor_bills_paid_status')
      const bare = (sp: DbOrTx, paidOn = PAID_ON) =>
        sp.insert(billPayments).values({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          billId: w.billId,
          vendorId: w.bua.id,
          paidOn,
          collectionAccountId: w.wema,
          settled: '100.00',
          whtAmount: '0.00',
          bankAmount: '100.00',
          settlesRest: false,
          payeeKind: 'company',
          payeeResident: true,
          payeeHasTaxId: true,
          payeeTaxIdLast4: '0001',
          payeeSmallDeclared: false,
          payerSmallCompany: false,
          monthBefore: '0.00',
          requestKey: '0190a000-0000-7000-8000-00000000abcd',
          recordedByUserId: w.tunde.user.id,
        })
      expect(
        await refusedBy(tx, async (sp) => {
          await bare(sp)
          await sp.execute(sql`update vendor_bills set status = 'part_paid',
            version = ${row.version + 1} where id = ${w.billId}`)
        }),
      ).toMatch(/^bill_payments_(balanced|posted)$/)
      expect(await refusedBy(tx, (sp) => bare(sp, '2026-12-09'))).toBe('bill_payments_open')
    }),
  )

  it('refuse a payment on a bill that is not approved', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const made = await w.client().finance.bills.create(
        w.poBill({
          purchaseOrderId: null,
          invoiceNumber: 'BUA-9',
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
      const got = await refusedBy(tx, (sp) =>
        sp.execute(sql`insert into bill_payments (organization_id, entity_id, bill_id, vendor_id,
          paid_on, collection_account_id, settled, wht_amount, bank_amount, settles_rest,
          payee_kind, payee_resident, payee_has_tax_id, payee_tax_id_last4,
          payee_small_declared, payer_small_company, month_before, request_key,
          recorded_by_user_id)
          values (${w.org.id}, ${w.victoria.id}, ${made.id}, ${w.bua.id}, ${PAID_ON}, ${w.wema},
            100, 0, 100, false, 'company', true, true, '0001', false, false, 0,
            '0190a000-0000-7000-8000-00000000abce', ${w.tunde.user.id})`),
      )
      expect(got).toBe('bill_payments_payable')
    }),
  )
})

describe('0111’s rules', () => {
  it('end the ₦2m limit on 31 Dec 2026 and add ₦8m and the small supplier from 2027', T, () =>
    withRollback(async (tx) => {
      const rows = await tx.execute<{
        code: string
        value: string
        from: string
        to: string | null
        unit: string
        verified: boolean
        long: boolean
      }>(sql`select code, value::text, effective_from::text as "from",
          effective_to::text as "to", unit::text, verified_at is not null as verified,
          length(source) > 20 as long
        from statutory_rules
        where code in ('wht.small_business_monthly_limit', 'wht.small_supplier_multiplier')
        order by code, effective_from`)
      expect(rows.rows).toEqual([
        {
          code: 'wht.small_business_monthly_limit',
          value: '2000000.0000',
          from: '2025-01-01',
          to: '2027-01-01',
          unit: 'naira',
          verified: false,
          long: true,
        },
        {
          code: 'wht.small_business_monthly_limit',
          value: '8000000.0000',
          from: '2027-01-01',
          to: null,
          unit: 'naira',
          verified: false,
          long: true,
        },
        {
          code: 'wht.small_supplier_multiplier',
          value: '1.0000',
          from: '2025-01-01',
          to: '2027-01-01',
          unit: 'multiplier',
          verified: false,
          long: true,
        },
        {
          code: 'wht.small_supplier_multiplier',
          value: '0.0000',
          from: '2027-01-01',
          to: null,
          unit: 'multiplier',
          verified: false,
          long: true,
        },
      ])
    }),
  )
})

describe('trade payables at the close', () => {
  it('agree with open bills less what payments settled by the day', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      await payAs(tx, w, await payInput(w, w.billId, '10000000.00'))
      const owner = await w.ctx(w.org.owner)
      const check = async (through: string) =>
        (await closeChecklistOf(owner, { entityId: w.victoria.id, through })).items.find(
          (i) => i.key === 'trade_payables',
        )
      // 2100 holds ₦11,070,000.00 for BUA; so do the open bills once the payment is taken off.
      expect(await check('2026-12-31')).toMatchObject({ state: 'done', count: 0 })
    }),
  )
})
