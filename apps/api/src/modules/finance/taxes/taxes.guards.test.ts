import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { whtRemittanceItems, whtRemittances } from '@/db/schema'
import { withRollback } from '@/test/db'
import { payAs, payInput } from '../bills/bills.pay.test-world'
import { reverseAs } from '../bills/bills-reversal.test-world'
import { openMonths } from './periods'
import {
  accountBill,
  DEC,
  REMIT_ON,
  remitAs,
  remitIn,
  type TaxesWorld,
  taxesWorld,
} from './taxes.test-world'

// 0115 at the table (Finance slice 10 plan §3): what a forgotten path or a hand-typed write can't
// do to a remittance, its items and credit notes, a remitted payment's reversal, and the two
// due-day rows.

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

/** A bare remittance row of `amount` over `count`, written by hand. */
const bare = (sp: DbOrTx, w: TaxesWorld, more: Partial<typeof whtRemittances.$inferInsert> = {}) =>
  sp
    .insert(whtRemittances)
    .values({
      organizationId: w.org.id,
      entityId: w.victoria.id,
      authority: 'nrs',
      authorityState: null,
      periodMonth: `${DEC}-01`,
      paidOn: REMIT_ON,
      collectionAccountId: w.wema,
      amount: '392000.00',
      paymentCount: 1,
      reference: 'HAND-1',
      requestKey: '0190c000-0000-7000-8000-000000000001',
      recordedByUserId: w.tunde.user.id,
      ...more,
    })
    .returning({ id: whtRemittances.id })

const item = (
  sp: DbOrTx,
  w: TaxesWorld,
  remittanceId: string,
  more: Partial<typeof whtRemittanceItems.$inferInsert> = {},
) =>
  sp.insert(whtRemittanceItems).values({
    organizationId: w.org.id,
    entityId: w.victoria.id,
    remittanceId,
    paymentId: w.buaPayment,
    vendorId: w.bua.id,
    amount: '392000.00',
    ...more,
  })

describe('the remittance guards', () => {
  it('keep remittances and items append-only and credit notes frozen but for email', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const out = await remitAs(tx, w, remitIn(w))
      const id = out.remittanceId
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`update wht_remittances set reference = 'x' where id = ${id}`),
        ),
      ).toBe('wht_remittances_append_only')
      expect(
        await refusedBy(tx, (sp) => sp.execute(sql`delete from wht_remittances where id = ${id}`)),
      ).toBe('wht_remittances_append_only')
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`delete from wht_remittance_items where remittance_id = ${id}`),
        ),
      ).toBe('wht_remittances_append_only')
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`update wht_credit_notes set snapshot = '{}'::jsonb
            where remittance_id = ${id}`),
        ),
      ).toBe('wht_credit_notes_frozen')
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`delete from wht_credit_notes where remittance_id = ${id}`),
        ),
      ).toBe('wht_credit_notes_frozen')
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`update wht_credit_notes set email_status = 'queued',
            email_next_at = now() where remittance_id = ${id}`),
        ),
      ).toBeNull()
    }),
  )

  it('refuse an item that covers what it may not', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const head = async (sp: DbOrTx, more: Partial<typeof whtRemittances.$inferInsert> = {}) => {
        const [r] = await bare(sp, w, more)
        if (!r) throw new Error('no remittance')
        return r.id
      }
      expect(
        await refusedBy(tx, async (sp) => item(sp, w, await head(sp), { amount: '1000.00' })),
      ).toBe('wht_remittance_items_coverable')
      expect(
        await refusedBy(tx, async (sp) => item(sp, w, await head(sp), { vendorId: w.roofing.id })),
      ).toBe('wht_remittance_items_coverable')
      // Paid on 20 Dec: a remittance of 19 Dec can't cover it, nor January's.
      expect(
        await refusedBy(tx, async (sp) => item(sp, w, await head(sp, { paidOn: '2026-12-19' }))),
      ).toBe('wht_remittance_items_coverable')
      expect(
        await refusedBy(tx, async (sp) =>
          item(sp, w, await head(sp, { periodMonth: '2027-01-01' })),
        ),
      ).toBe('wht_remittance_items_coverable')
      // Ade's WHT is Ogun's, never the NRS's.
      const ade = w.ade
      if (!ade) throw new Error('no Ade')
      expect(
        await refusedBy(tx, async (sp) =>
          item(sp, w, await head(sp, { amount: '40000.00' }), {
            paymentId: ade.paymentId,
            vendorId: w.roofer.id,
            amount: '40000.00',
          }),
        ),
      ).toBe('wht_remittance_items_coverable')
    }),
  )

  it('refuse a remittance that disagrees with its items, or has no entry', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      // No items at all.
      expect(await refusedBy(tx, (sp) => bare(sp, w))).toBe('wht_remittances_balanced')
      // Items that add up, but no credit note.
      expect(
        await refusedBy(tx, async (sp) => {
          const [r] = await bare(sp, w)
          if (!r) throw new Error('no remittance')
          await item(sp, w, r.id)
        }),
      ).toBe('wht_remittances_balanced')
      // Covered twice: the service's remittance, then a hand-typed one over BUA's payment.
      await remitAs(tx, w, remitIn(w))
      expect(
        await refusedBy(tx, async (sp) => {
          const [r] = await bare(sp, w, { requestKey: '0190c000-0000-7000-8000-000000000002' })
          if (!r) throw new Error('no remittance')
          await item(sp, w, r.id)
        }),
      ).toBe('wht_remittances_balanced')
    }),
  )

  it('refuse a row written under the commit check’s watermark', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const out = await remitAs(tx, w, remitIn(w))
      await tx.execute(sql`set constraints all immediate`)
      const low = '00000000-0000-7000-8000-000000000000'
      const ade = w.ade
      if (!ade) throw new Error('no Ade')
      expect(
        await refusedBy(tx, (sp) =>
          item(sp, w, out.remittanceId, {
            id: low,
            paymentId: ade.paymentId,
            vendorId: w.roofer.id,
            amount: '40000.00',
          }),
        ),
      ).toBe('wht_remittances_balanced')
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`insert into wht_credit_notes (id, organization_id, entity_id, number,
              remittance_id, payment_id, vendor_id, snapshot)
            values (${low}, ${w.org.id}, ${w.victoria.id}, 99, ${out.remittanceId},
              ${ade.paymentId}, ${w.roofer.id}, '{}'::jsonb)`),
        ),
      ).toBe('wht_remittances_balanced')
      await tx.execute(sql`set constraints all deferred`)
    }),
  )

  it('refuse a remittance in a company whose books haven’t started', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      expect(
        await refusedBy(tx, (sp) =>
          bare(sp, w, { entityId: w.parkview.id, collectionAccountId: w.access }),
        ),
      ).toBe('wht_remittances_open')
    }),
  )

  it('refuse a reversal of a remitted payment, written by hand', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await remitAs(tx, w, remitIn(w))
      expect(
        await refusedBy(tx, (sp) =>
          sp.execute(sql`insert into bill_payment_reversals
            (organization_id, entity_id, payment_id, bill_id, reversed_on, reason,
              approval_request_id, asked_by_user_id, reversed_by_user_id)
            values (${w.org.id}, ${w.victoria.id}, ${w.buaPayment}, ${w.billId}, ${REMIT_ON},
              'By hand', uuidv7(), ${w.tunde.user.id}, ${w.org.owner.id})`),
        ),
      ).toBe('bill_payment_reversals_unremitted')
    }),
  )

  it('an item for a reversed payment is refused', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await reverseAs({ ...w, paymentId: w.buaPayment })
      expect(
        await refusedBy(tx, async (sp) => {
          const [r] = await bare(sp, w)
          if (!r) throw new Error('no remittance')
          await item(sp, w, r.id)
        }),
      ).toBe('wht_remittance_items_coverable')
    }),
  )
})

describe('the due-day rows', () => {
  it('are seeded unverified from 2025, and a day of month is 1 to 31 and whole', T, () =>
    withRollback(async (tx) => {
      const rows = await tx.execute<{ code: string; value: string; verified: boolean }>(sql`
        select code, value::text, verified_at is not null as verified from statutory_rules
        where code like 'wht.remittance_day_%' order by code`)
      expect(rows.rows).toEqual([
        { code: 'wht.remittance_day_federal', value: '21.0000', verified: false },
        { code: 'wht.remittance_day_state', value: '30.0000', verified: false },
      ])
      for (const value of ['32', '0', '21.5']) {
        expect(
          await refusedBy(tx, (sp) =>
            sp.execute(sql`insert into statutory_rules
              (code, jurisdiction, value, unit, effective_from, source)
              values ('wht.remittance_day_test', 'NG', ${value}, 'day_of_month', '2030-01-01',
                'test')`),
          ),
        ).toBe('statutory_rules_day_of_month')
      }
    }),
  )
})

describe('the open months by sums', () => {
  it('equal the months a per-payment anti-join finds, after remittances and reversals', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const pay = async (number: string, total: string, on: string) => {
        const billId = await accountBill(tx, w, { number, total, vendorId: w.roofing.id })
        const out = await payAs(tx, w, await payInput(w, billId, total, { paidOn: on }), on)
        return { billId, paymentId: out.paymentId }
      }
      // December's NRS remitted; a later December payment, a January one and Ogun left; a
      // 11 Dec payment made after the remittance, reversed; a February payment remitted in full.
      await remitAs(tx, w, remitIn(w, { paidOn: '2026-12-20' }), '2026-12-20')
      await pay('LRC-L1', '1000000.00', '2026-12-28')
      await pay('LRC-J1', '500000.00', '2027-01-05')
      const gone = await pay('LRC-D1', '250000.00', '2026-12-11')
      await reverseAs({ ...w, ...gone }, gone.paymentId)
      await pay('LRC-F1', '750000.00', '2027-02-03')
      await remitAs(
        tx,
        w,
        remitIn(w, {
          month: '2027-02',
          paidOn: '2027-02-10',
          expectedAmount: '15000.00',
          expectedCount: 1,
        }),
        '2027-02-10',
      )
      const company = [{ id: w.victoria.id, name: 'Victoria Gardens Dev. Ltd' }]
      const anti = await tx.execute<{ entity_id: string; month: string }>(sql`
        select distinct p.entity_id, date_trunc('month', p.paid_on)::date::text as month
        from bill_payments p
        where p.organization_id = ${w.org.id} and p.entity_id = ${w.victoria.id}
          and p.wht_amount > 0
          and not exists (select 1 from bill_payment_reversals v
            where v.organization_id = p.organization_id and v.payment_id = p.id)
          and not exists (select 1 from wht_remittance_items i
            where i.organization_id = p.organization_id and i.payment_id = p.id)
        order by 2 desc`)
      expect(anti.rows.map((r) => r.month)).toEqual(['2027-01-01', '2026-12-01'])
      expect(await openMonths(tx, w.org.id, company, null)).toEqual(anti.rows)
      expect(await openMonths(tx, w.org.id, company, '2027-01-01')).toEqual(
        anti.rows.filter((r) => r.month < '2027-01-01'),
      )
    }),
  )
})
