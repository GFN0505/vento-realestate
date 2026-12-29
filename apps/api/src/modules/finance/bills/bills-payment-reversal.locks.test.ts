import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { billPaymentReversals } from '@/db/schema'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { financeOverview } from '../overview.service'
import { voidAsTunde } from './bills.approve.test-world'
import { PAID_ON, payAs, payInput, payWorld, TOTAL } from './bills.pay.test-world'
import { paymentEntryOf, reverseAs, WHY } from './bills-reversal.test-world'

// A payment made in a month locked since (decision 0084): its reversal posts today and the month's
// figures stand. 0113 lets a bill move back from paid or part paid although its bill date is in a
// locked month, so the raw writes below try to use that to change such a bill some other way.
// November 2026 is behind the real clock for good, so "today" is always open.

const T = { timeout: 120_000 }
const NOV_PAID = '2026-11-20'
const HALF = '10535000.00'

/** BILL-0001 and its books moved back to November (past the guards), then paid `settle` there. */
async function novemberWorld(tx: DbOrTx, settleAmount = TOTAL) {
  const w = await payWorld(tx)
  await tx.execute(sql`set local session_replication_role = replica`)
  const recorded = sql`(select entry_id from posting_links where source_id = ${w.billId}
    and event = 'recorded')`
  await tx.execute(sql`update journal_entries set entry_date = '2026-11-15'
    where organization_id = ${w.org.id} and id = ${recorded}`)
  await tx.execute(sql`update journal_lines set entry_date = '2026-11-15'
    where organization_id = ${w.org.id} and entry_id = ${recorded}`)
  await tx.execute(sql`update books_settings set ledger_start_on = '2026-10-31'
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
  await tx.execute(sql`update vendor_bills set bill_date = '2026-11-15',
    invoice_date = '2026-11-15' where id = ${w.billId}`)
  await tx.execute(sql`set local session_replication_role = origin`)
  const input = await payInput(w, w.billId, settleAmount, { paidOn: NOV_PAID })
  const { paymentId } = await payAs(tx, w, input, NOV_PAID)
  const lock = () => lockBooksForTest(tx, w.org, w.victoria.id, '2026-11-30')
  return { ...w, paymentId, lock }
}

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

const set = (billId: string, assignments: string) => (sp: DbOrTx) =>
  sp.execute(sql`update vendor_bills set ${sql.raw(assignments)}, version = version + 1
    where id = ${billId}`)

describe('a payment in a month locked since', () => {
  it('reverses today: November keeps its figures, today takes it off', T, () =>
    withRollback(async (tx) => {
      const w = await novemberWorld(tx)
      await w.lock()
      await reverseAs(w)
      await settle(tx)
      const mirror = await paymentEntryOf(tx, w.org.id, w.paymentId, 'reversed')
      expect(mirror[0]?.entry_date).toBe(lagosTodayIso())
      expect((await w.billRow(w.billId)).status).toBe('approved')
      const ctx = await w.ctx(w.org.owner)
      expect((await financeOverview(ctx, {}, '2026-11-28')).spent).toMatchObject({
        amountNgn: '20678000.00',
        count: 0,
      })
      expect((await financeOverview(ctx, {}, lagosTodayIso())).spent).toMatchObject({
        amountNgn: '-20678000.00',
        whtNgn: '-392000.00',
        count: 0,
      })
    }),
  )

  it('trade payables still count it paid as at a day before the reversal', T, () =>
    withRollback(async (tx) => {
      const w = await novemberWorld(tx)
      await reverseAs(w)
      await settle(tx)
      const list = await closeChecklistOf(await contextFor(tx, w.org.owner, w.org), {
        entityId: w.victoria.id,
        through: '2026-11-30',
      })
      expect(list.items.find((i) => i.key === 'trade_payables')).toMatchObject({ state: 'done' })
    }),
  )
})

describe('a bill dated in a locked month changes only by a reversal', () => {
  // One of the bill's own guards or checks, so a typo in the SQL can't pass as a refusal.
  const GUARD = /^vendor_bills?_[a-z_]+$/

  const MOVES = [
    "status = 'approved'",
    "status = 'part_paid'",
    "status = 'void'",
    "status = 'waiting'",
    "status = 'draft'",
    "status = 'approved', bill_date = '2026-12-01'",
    "status = 'approved', due_date = '2027-03-01'",
    "status = 'approved', total = 1, subtotal = 1, invoice_total = 1",
    "bill_date = '2026-12-01'",
    'total = total + 1, subtotal = subtotal + 1',
  ]

  it.each([
    ['paid', TOTAL],
    ['part paid', HALF],
  ])('refuses every raw change to a %s bill', T, (_label, amount) =>
    withRollback(async (tx) => {
      const w = await novemberWorld(tx, amount)
      await w.lock()
      const before = await w.billRow(w.billId)
      // Its own status is a version bump only, which nothing forbids.
      for (const move of MOVES.filter((m) => m !== `status = '${before.status}'`)) {
        expect(await refusedBy(tx, set(w.billId, move)), move).toMatch(GUARD)
      }
    }),
  )

  it('refuses a reversal row dated in the locked month', T, () =>
    withRollback(async (tx) => {
      const w = await novemberWorld(tx)
      await w.lock()
      const request = await tx.execute<{ id: string }>(sql`
        select id from approval_requests where organization_id = ${w.org.id} limit 1`)
      expect(
        await refusedBy(tx, (sp) =>
          sp.insert(billPaymentReversals).values({
            organizationId: w.org.id,
            entityId: w.victoria.id,
            paymentId: w.paymentId,
            billId: w.billId,
            reason: WHY,
            reversedOn: '2026-11-30',
            approvalRequestId: request.rows[0]?.id ?? '',
            askedByUserId: w.tunde.user.id,
            reversedByUserId: w.org.owner.id,
          }),
        ),
      ).toBe('ledger_source_open')
    }),
  )

  it('once reversed, can’t be moved on again without a payment or a void entry', T, () =>
    withRollback(async (tx) => {
      const w = await novemberWorld(tx)
      await w.lock()
      await reverseAs(w)
      await settle(tx)
      for (const move of [
        "status = 'paid'",
        "status = 'part_paid'",
        "status = 'void'",
        "status = 'draft'",
        "status = 'waiting'",
        "bill_date = '2026-12-01'",
      ]) {
        expect(await refusedBy(tx, set(w.billId, move)), move).toMatch(GUARD)
      }
    }),
  )
})

describe('after the reversal, through the app', () => {
  it('pays again in an open month, never back into the locked one', T, () =>
    withRollback(async (tx) => {
      const w = await novemberWorld(tx)
      await w.lock()
      await reverseAs(w)
      await settle(tx)
      await expect(
        payAs(tx, w, await payInput(w, w.billId, TOTAL, { paidOn: NOV_PAID })),
      ).rejects.toMatchObject({ data: { reason: 'books_locked' } })
      const again = await payAs(tx, w, await payInput(w, w.billId, TOTAL), PAID_ON)
      expect(again.bill).toMatchObject({ status: 'paid', billDate: '2026-11-15' })
    }),
  )

  it('voids, with the void’s mirror posted today', T, () =>
    withRollback(async (tx) => {
      const w = await novemberWorld(tx)
      await w.lock()
      await reverseAs(w)
      await settle(tx)
      const bill = await voidAsTunde(w, tx, w.billId, 'Recorded against the wrong PO.')
      expect(bill.status).toBe('void')
    }),
  )
})
