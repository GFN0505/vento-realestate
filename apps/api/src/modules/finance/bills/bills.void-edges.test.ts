import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { lockBooksForTest } from '@/test/lock-books'
import { grniFor, rulesWorld, sentAndApproved, voidAsTunde } from './bills.approve.test-world'
import { companyBalances, posting, rows, waiting } from './bills.edges.test-world'

// Void at its edges (slice 8 plan §2 rule 13): the void's day in a locked month, a locked bill
// month for bills that posted nothing, payments, and the mirror's date and link.

const T = { timeout: 120_000 }
const WHY = 'Entered against the wrong order.'

/** The last day of the current Lagos month, so that today is locked. */
function monthEnd() {
  const [y, m] = lagosTodayIso().split('-').map(Number)
  return new Date(Date.UTC(y ?? 0, m ?? 0, 0)).toISOString().slice(0, 10)
}

describe('bills.void edges', () => {
  it(
    'an approved bill: asking is refused when today is in a locked month; nothing changes',
    T,
    () =>
      withRollback(async (tx) => {
        const w = await rulesWorld(tx)
        const { id } = await sentAndApproved(w, tx)
        const row = await w.billRow(id)
        await lockBooksForTest(tx, w.org, w.victoria.id, monthEnd())
        await expect(
          w.client().finance.bills.void({ id, version: row.version, reason: WHY }),
        ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'books_locked' } })
        expect(await w.billRow(id)).toMatchObject({ status: 'approved', version: row.version })
        expect(await posting(tx, w.org.id, id, 'voided')).toEqual([])
        const asked = await tx.execute(sql`select 1 from approval_requests
        where organization_id = ${w.org.id} and subject_id = ${id}
          and action_key = 'finance.bill.void'`)
        expect(asked.rows).toEqual([])
      }),
  )

  it('a draft and a waiting bill in a locked month can still be voided', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const draft = await w
        .client()
        .finance.bills.create(
          w.poBill({ invoiceNumber: 'D-1', invoiceTotal: '105350.00' }, { quantity: '10' }),
        )
      const sent = await waiting(w, w.poBill({ invoiceTotal: '105350.00' }, { quantity: '10' }))
      await lockBooksForTest(tx, w.org, w.victoria.id, monthEnd())
      for (const b of [draft, sent]) {
        const v = await w.client().finance.bills.void({ id: b.id, version: b.version, reason: WHY })
        expect(v.bill.status).toBe('void')
      }
    }),
  )

  it('the mirror is dated the Lagos void day, reverses the entry and carries the reason', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(
        w,
        tx,
        w.poBill({ invoiceTotal: '21285000.40' }, { rate: '9900' }),
      )
      await voidAsTunde(w, tx, id, WHY)
      const r = await tx.execute<Record<string, unknown>>(sql`
        select v.entry_date::text as day, v.reason, v.reverses_entry_id = o.id as reverses
        from journal_entries v join journal_entries o
          on o.source_id = v.source_id and o.event = 'recorded'
        where v.organization_id = ${w.org.id} and v.source_id = ${id} and v.event = 'voided'`)
      expect(r.rows).toEqual([{ day: lagosTodayIso(), reason: WHY, reverses: true }])
      // The mirror names the void's approval request (decision 0082).
      const named = await tx.execute<{ action_key: string }>(sql`
        select q.action_key from journal_entries v
        join approval_requests q on q.organization_id = v.organization_id
          and q.id = v.approval_request_id
        where v.organization_id = ${w.org.id} and v.source_id = ${id} and v.event = 'voided'`)
      expect(named.rows).toEqual([{ action_key: 'finance.bill.void' }])
      const recorded = rows(await posting(tx, w.org.id, id))
      expect(rows(await posting(tx, w.org.id, id, 'voided'))).toEqual(
        recorded.map((l) => [l[0], l[2], l[1]]),
      )
      expect(await grniFor(tx, w)).toBe('19600000.00')
      expect((await companyBalances(tx, w.org.id)).every((n) => n === '0.00')).toBe(true)
    }),
  )

  it.each(['part_paid', 'paid'])('is refused once the bill is %s', T, (status) =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(w, tx)
      // Slice 9 sets these; nothing does yet, so the status is forced past the guards.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update vendor_bills set status = ${status}::vendor_bill_status
        where id = ${id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const row = await w.billRow(id)
      await expect(
        w.client().finance.bills.void({ id, version: row.version, reason: WHY }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'bill_paid' } })
      expect(await posting(tx, w.org.id, id, 'voided')).toEqual([])
    }),
  )
})
