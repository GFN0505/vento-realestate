import { Decimal, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { billPaymentReversals } from '@/db/schema'
import { settle, writeEntry } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { type PaidWorld, paidWorld, reverseAs, WHY } from './bills-reversal.test-world'

// 0112 and 0113 at the table (Finance slice 9 plan §3): what a forgotten path or a hand-typed
// write can't do to a payment's reversal, and the bill's way back from paid.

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

/** A reversal row for the world's payment, as only the approval writes it. */
const rawReversal = (sp: DbOrTx, w: PaidWorld, requestId: string, reversedOn = lagosTodayIso()) =>
  sp.insert(billPaymentReversals).values({
    organizationId: w.org.id,
    entityId: w.victoria.id,
    paymentId: w.paymentId,
    billId: w.billId,
    reason: WHY,
    reversedOn,
    approvalRequestId: requestId,
    askedByUserId: w.tunde.user.id,
    reversedByUserId: w.org.owner.id,
  })

/** Any approval request of the organization (the foreign key only asks that it exists). */
async function someRequest(tx: DbOrTx, w: PaidWorld) {
  const r = await tx.execute<{ id: string }>(sql`select id from approval_requests
    where organization_id = ${w.org.id} limit 1`)
  const id = r.rows[0]?.id
  if (!id) throw new Error('no request')
  return id
}

describe('the reversal guards', () => {
  it('freeze a paid or part-paid bill’s void fields, even with the status moving back', T, () =>
    withRollback(async (tx) => {
      for (const settled of [undefined, '1000.00']) {
        const w = await paidWorld(tx, { settle: settled })
        const id = sql`where id = ${w.billId}`
        for (const write of [
          sql`update vendor_bills set void_reason = 'Entered twice', version = version + 1 ${id}`,
          sql`update vendor_bills set voided_at = now(), voided_by_user_id = ${w.org.owner.id},
            void_reason = 'Entered twice', status = 'approved', version = version + 1 ${id}`,
        ]) {
          expect(await refusedBy(tx, (sp) => sp.execute(write))).toBe('vendor_bills_flow')
        }
      }
    }),
  )

  it('keep reversals append-only and one per payment', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      await reverseAs(w)
      await settle(tx)
      const where = sql`where payment_id = ${w.paymentId}`
      for (const write of [
        sql`update bill_payment_reversals set reason = 'Something else.' ${where}`,
        sql`delete from bill_payment_reversals ${where}`,
        sql`truncate bill_payment_reversals`,
      ]) {
        expect(await refusedBy(tx, (sp) => sp.execute(write))).toBe(
          'bill_payment_reversals_append_only',
        )
      }
      const request = await someRequest(tx, w)
      expect(await refusedBy(tx, (sp) => rawReversal(sp, w, request))).toBe(
        'bill_payment_reversals_payment_unique',
      )
    }),
  )

  it('refuse a reversal dated before its payment, or without its mirror entry', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const request = await someRequest(tx, w)
      expect(await refusedBy(tx, (sp) => rawReversal(sp, w, request, '2026-12-19'))).toBe(
        'bill_payment_reversals_open',
      )
      expect(
        await refusedBy(tx, async (sp) => {
          await rawReversal(sp, w, request)
          await sp.execute(sql`update vendor_bills set status = 'approved', version = version + 1
            where id = ${w.billId}`)
        }),
      ).toBe('bill_payment_reversals_posted')
    }),
  )

  it('refuse a bill moved back from paid while its payment is live', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      for (const status of ['approved', 'part_paid']) {
        expect(
          await refusedBy(tx, (sp) =>
            sp.execute(sql`update vendor_bills set status = ${status},
              version = version + 1 where id = ${w.billId}`),
          ),
        ).toBe('vendor_bills_paid_status')
      }
    }),
  )

  it('refuse a reversed entry for a payment that has no reversal', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const paid = await tx.execute<{
        entry_id: string
        account_id: string
        debit: string
        credit: string
        contact_id: string | null
        collection_account_id: string | null
        currency_amount: string
      }>(sql`
        select l.entry_id, l.account_id, l.debit::text, l.credit::text, l.contact_id,
          l.collection_account_id, l.currency_amount::text
        from posting_links p join journal_lines l on l.organization_id = p.organization_id
          and l.entry_id = p.entry_id
        where p.source_id = ${w.paymentId} and p.event = 'paid' order by l.position`)
      const reverses = paid.rows[0]?.entry_id
      const lines = paid.rows.map((l) => ({
        accountId: l.account_id,
        debit: l.credit,
        credit: l.debit,
        contactId: l.contact_id,
        collectionAccountId: l.collection_account_id,
        currencyAmount: new Decimal(l.currency_amount).neg().toFixed(2),
      }))
      expect(
        await refusedBy(tx, (sp) =>
          writeEntry(sp, w.org, {
            entityId: w.victoria.id,
            entryDate: lagosTodayIso(),
            sourceType: 'bill_payment',
            sourceId: w.paymentId,
            reverses,
            lines,
          }),
        ),
      ).toBe('bill_payment_reversals_posted')
    }),
  )
})
