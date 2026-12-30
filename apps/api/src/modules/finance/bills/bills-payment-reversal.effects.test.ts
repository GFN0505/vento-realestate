import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { waitingJournals } from '@/modules/ledger/close/waiting'
import { settle } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { lockBooksForTest } from '@/test/lock-books'
import { financeHome } from '../home.service'
import { financeOverview } from '../overview.service'
import { voidAsTunde } from './bills.approve.test-world'
import { PAID_ON, payAs, payInput, TOTAL, whtRows } from './bills.pay.test-world'
import {
  askReversal,
  HALF,
  type PaidWorld,
  paidWorld,
  reverseAs,
} from './bills-reversal.test-world'
import { monthBefore } from './pay-facts'

// What a reversed payment no longer counts in (decision 0084: "live" means no reversal row):
// what is left, You owe, Bills to pay, the list, the bases a later payment takes, the month's
// small-payer sum, trade payables; and what it allows: paying again and voiding once every
// payment is reversed. Also a reversal waiting in the month being locked, and a bill dated in a
// month locked since going back to approved.

const T = { timeout: 120_000 }

function monthEnd() {
  const [y, m] = lagosTodayIso().split('-').map(Number)
  return new Date(Date.UTC(y ?? 0, m ?? 0, 0)).toISOString().slice(0, 10)
}

async function reversed(tx: DbOrTx, o: Parameters<typeof paidWorld>[1] = {}) {
  const w = await paidWorld(tx, o)
  await reverseAs(w)
  await settle(tx)
  return w
}

const month = (tx: DbOrTx, w: PaidWorld) =>
  monthBefore(tx, w.org.id, { entityId: w.victoria.id, vendorId: w.bua.id, paidOn: PAID_ON })

describe('a reversed payment is no longer live', () => {
  it('You owe, Bills to pay and the list read the whole bill as owed again', T, () =>
    withRollback(async (tx) => {
      const w = await reversed(tx)
      const ctx = await w.ctx(w.org.owner)
      expect((await financeOverview(ctx, {}, '2027-01-05')).youOwe).toMatchObject({
        amountNgn: TOTAL,
        count: 1,
      })
      expect((await financeHome(ctx, {}, '2027-01-05')).billsDue).toMatchObject([
        { billId: w.billId, outstanding: TOTAL },
      ])
      const list = await w.client().finance.bills.list({ page: 1, pageSize: 20 })
      expect(list.items.find((r) => r.id === w.billId)).toMatchObject({
        status: 'approved',
        outstanding: TOTAL,
      })
    }),
  )

  it('leaves the month’s small-payer sum and the bases a new payment takes', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      expect(await month(tx, w)).toBe('19600000.00')
      await reverseAs(w)
      await settle(tx)
      expect(await month(tx, w)).toBe('0')
      // Paying it all again takes each line's whole amount as its base, as the first did.
      const again = await payAs(tx, w, await payInput(w, w.billId, TOTAL), PAID_ON)
      expect(again.bill).toMatchObject({ status: 'paid', paid: TOTAL, outstanding: '0.00' })
      expect((await whtRows(tx, w.org.id, again.paymentId))[0]).toMatchObject({
        base: '19600000.00',
        amount: '392000.00',
      })
    }),
  )

  it('a bill can be voided once every payment is reversed, and not before', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const row = await w.billRow(w.billId)
      await expect(
        w.client().finance.bills.void({ id: w.billId, version: row.version, reason: 'Wrong.' }),
      ).rejects.toMatchObject({ data: { reason: 'bill_paid' } })
      await reverseAs(w)
      await settle(tx)
      expect((await w.client().finance.bills.get({ id: w.billId })).can.void).toBe(true)
      const bill = await voidAsTunde(w, tx, w.billId, 'Recorded against the wrong PO.')
      expect(bill.status).toBe('void')
      expect(bill.payments[0]?.reversal?.state).toBe('reversed')
    }),
  )

  it('trade payables agree after a reversal, as at the month end', T, () =>
    withRollback(async (tx) => {
      const w = await reversed(tx, { settle: HALF })
      const l = await closeChecklistOf(await contextFor(tx, w.org.owner, w.org), {
        entityId: w.victoria.id,
        through: monthEnd(),
      })
      expect(l.items.find((i) => i.key === 'trade_payables')).toMatchObject({ state: 'done' })
    }),
  )

  it('Spent nets the reversal in its month and counts no live payment', T, () =>
    withRollback(async (tx) => {
      const w = await reversed(tx)
      const spent = (await financeOverview(await w.ctx(w.org.owner), {}, lagosTodayIso())).spent
      // Paid on 20 Dec and reversed today: in December both, so nothing was spent.
      if (lagosTodayIso().startsWith('2026-12')) {
        expect(spent).toMatchObject({ amountNgn: '0.00', count: 0, whtNgn: '0.00' })
      } else {
        expect(spent?.count).toBe(0)
      }
    }),
  )
})

describe('around a lock', () => {
  it('a reversal waiting is listed with its payment’s month', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const { requestId } = await askReversal(w, w.paymentId)
      const l = await closeChecklistOf(await contextFor(tx, w.org.owner, w.org), {
        entityId: w.victoria.id,
        through: '2026-12-31',
      })
      expect(l.waiting).toContainEqual(
        expect.objectContaining({
          kind: 'payment_reversal',
          requestId,
          billId: w.billId,
          billNumber: 'BILL-0001',
          on: PAID_ON,
        }),
      )
    }),
  )

  it('a reversal of a payment in an ended month is a note on locking that month only', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      const { requestId } = await askReversal(w, w.paymentId)
      // The payment dated in November (forced past the guards): a month that can be locked.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update bill_payments set paid_on = '2026-11-20'
        where organization_id = ${w.org.id} and id = ${w.paymentId}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const nov = { from: '2026-11-01', through: '2026-11-30' }
      const listed = await waitingJournals(tx, w.org.id, w.victoria.id, nov)
      expect(listed.rows).toEqual([
        expect.objectContaining({ kind: 'payment_reversal', requestId, on: '2026-11-20' }),
      ])
      // Its mirror posts on the approval day, so no later month lists it.
      const dec = { from: '2026-12-01', through: '2026-12-31' }
      expect((await waitingJournals(tx, w.org.id, w.victoria.id, dec)).rows).toEqual([])
    }),
  )

  it('a bill dated in a month locked since still goes back to approved', T, () =>
    withRollback(async (tx) => {
      const w = await paidWorld(tx)
      // The books from 31 Oct and the bill and its entry dated 15 Nov (forced past the guards),
      // then November locked: the paid bill's date is in a locked month, today isn't.
      await tx.execute(sql`set local session_replication_role = replica`)
      for (const table of ['journal_entries', 'journal_lines']) {
        await tx.execute(sql`update ${sql.identifier(table)} set entry_date = '2026-11-15'
          where organization_id = ${w.org.id} and ${sql.raw(table === 'journal_entries' ? 'id' : 'entry_id')}
            = (select entry_id from posting_links where source_id = ${w.billId}
              and event = 'recorded')`)
      }
      await tx.execute(sql`update books_settings set ledger_start_on = '2026-10-31'
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await tx.execute(sql`update vendor_bills set bill_date = '2026-11-15',
          invoice_date = '2026-11-15'
        where id = ${w.billId}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await lockBooksForTest(tx, w.org, w.victoria.id, '2026-11-30')
      await reverseAs(w)
      await settle(tx)
      expect((await w.billRow(w.billId)).status).toBe('approved')
    }),
  )
})
