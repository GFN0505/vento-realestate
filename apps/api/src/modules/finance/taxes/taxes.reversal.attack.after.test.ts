import { lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { settle } from '@/modules/ledger/ledger.test-world'
import { post } from '@/modules/ledger/seam'
import { withRollback } from '@/test/db'
import { approveAs } from '../bills/bills.approve.test-world'
import { reverseAs } from '../bills/bills-reversal.test-world'
import { financeOverview } from '../overview.service'
import {
  askRemittanceReversal,
  REMITTED_ON,
  type RemittedWorld,
  remittedWorld,
} from './taxes.reversal.test-world'
import { creditNotes, ogunKey, remitAs, remitIn } from './taxes.test-world'

// Attack tests, decision 0086: what follows a reversal, more than once over: note numbers, the
// ledger per vendor, a payment reversed from a reversed remittance, and the checklist and Taxes
// due tile as at days before, between and after.

const T = { timeout: 120_000 }

async function reverse(tx: DbOrTx, w: RemittedWorld, remittanceId: string) {
  const { requestId } = await askRemittanceReversal(tx, w, remittanceId)
  await approveAs(await w.ctx(w.org.owner), requestId)
  await settle(tx)
}

/** A reversal dated `on` (any day, even past today), written as an approval would (the day's guards off). */
async function reverseOn(tx: DbOrTx, w: RemittedWorld, remittanceId: string, on: string) {
  const req = await tx.execute<{ id: string }>(sql`
    insert into approval_requests (organization_id, action_key, module, entity_id, subject_type,
      subject_id, payload, summary, reason, maker_member_id, maker_user_id, maker_name, status,
      step_count, policy, expires_at, decided_at)
    values (${w.org.id}, 'finance.wht_remittance.reverse', 'finance', ${w.victoria.id},
      'wht_remittance', ${remittanceId}, '{}'::jsonb, '{}'::jsonb, 'Wrong account.',
      ${w.tunde.member.id}, ${w.tunde.user.id}, 'Tunde Bakare', 'approved', 1, 'test',
      now() + interval '1 day', now())
    returning id`)
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`insert into wht_remittance_reversals (organization_id, entity_id,
      remittance_id, reason, reversed_on, approval_request_id, asked_by_user_id,
      reversed_by_user_id)
    values (${w.org.id}, ${w.victoria.id}, ${remittanceId}, 'Wrong account.', ${on},
      ${req.rows[0]?.id ?? ''}, ${w.tunde.user.id}, ${w.org.owner.id})`)
  await tx.execute(sql`set local session_replication_role = origin`)
  await post(
    tx,
    { organizationId: w.org.id, userId: w.tunde.user.id, name: 'Tunde Bakare' },
    { source: 'wht_remittance', id: remittanceId, event: 'reversed' },
  )
  await settle(tx)
}

const again = (tx: DbOrTx, w: RemittedWorld, reference: string, more = {}) =>
  remitAs(tx, w, remitIn(w, { paidOn: REMITTED_ON, reference, ...more }), lagosTodayIso())

/** Net debit less credit per account and vendor over every WHT remittance entry. */
async function netPerVendor(tx: DbOrTx, w: RemittedWorld) {
  const r = await tx.execute<{ code: string; contact: string | null; net: string }>(sql`
    select a.code, l.contact_id as contact, (sum(l.debit) - sum(l.credit))::text as net
    from journal_entries e
    join journal_lines l on l.organization_id = e.organization_id and l.entry_id = e.id
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where e.organization_id = ${w.org.id} and e.source_type = 'wht_remittance'
    group by 1, 2 order by 1, 3`)
  return r.rows
}

async function checksAsAt(w: RemittedWorld, through: string) {
  const list = await closeChecklistOf(await w.ctx(w.org.owner), {
    entityId: w.victoria.id,
    through,
  })
  const of = (key: string) => list.items.find((i) => i.key === key)
  return { toRemit: of('wht_to_remit'), payable: of('wht_payable') }
}

describe('remitting and reversing the same period more than once', () => {
  it('never reuses a cancelled note number, and nets each vendor to one remittance', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await reverse(tx, w, w.remittanceId)
      const second = await again(tx, w, 'NRS-TWO')
      await reverse(tx, w, second.remittanceId)

      // Both reversed: each vendor and the bank net to nil.
      expect((await netPerVendor(tx, w)).map((l) => l.net)).toEqual(['0.00', '0.00', '0.00'])

      const third = await again(tx, w, 'NRS-THREE')

      const numbers = []
      for (const id of [w.remittanceId, second.remittanceId, third.remittanceId]) {
        numbers.push((await creditNotes(tx, w.org.id, id)).map((n) => n.number))
      }
      expect(numbers).toEqual([
        [1, 2],
        [3, 4],
        [5, 6],
      ])
      const net = await netPerVendor(tx, w)
      expect(net.map((l) => l.net).sort()).toEqual(['-892000.00', '392000.00', '500000.00'])
    }),
  )

  it('agrees on the control pair as at a day covered by three remittances of one month', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await reverseOn(tx, w, w.remittanceId, '2027-01-05')
      const second = await again(tx, w, 'NRS-TWO')
      await reverseOn(tx, w, second.remittanceId, '2027-01-06')
      await again(tx, w, 'NRS-THREE')

      // At December's end, before either reversal, all three remittances are dated on or before it.
      const { toRemit, payable } = await checksAsAt(w, '2026-12-31')

      expect(payable).toMatchObject({ state: 'done', amount: '0.00' })
      expect(toRemit).toMatchObject({ state: 'done', amount: '0.00' })
    }),
  )

  it('reads the checklist after a reversal, before and after the tax is due', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      // Dated in December, not today: as at 31 Dec the reversal has happened whatever the clock.
      await reverseOn(tx, w, w.remittanceId, '2026-12-28')

      const after = await checksAsAt(w, '2026-12-31')
      const overdue = await checksAsAt(w, '2027-01-31')

      expect(after.toRemit).toMatchObject({ state: 'done', amount: '892000.00' })
      expect(overdue.toRemit).toMatchObject({ state: 'open', amount: '892000.00' })
      for (const c of [after, overdue]) {
        expect(c.payable).toMatchObject({ state: 'done' })
      }
    }),
  )

  it('turns the tile overdue the day after the due date once reversed', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      const tile = async (today: string) =>
        (await financeOverview(await w.ctx(), {}, today)).taxesDue
      expect((await tile('2027-01-22'))?.next).toBeNull()

      await reverse(tx, w, w.remittanceId)

      expect((await tile('2027-01-21'))?.next).toMatchObject({ overdue: false })
      expect(await tile('2027-01-22')).toMatchObject({
        next: { overdue: true, amountNgn: '892000.00' },
        overdueNgn: '892000.00',
        lastRemittedOn: null,
      })
    }),
  )

  it('keeps the other authority’s remittance live, and as the last remitted', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx, { ade: true })
      const today = lagosTodayIso()
      const ogun = await remitAs(
        tx,
        w,
        remitIn(w, {
          ...ogunKey(w),
          paidOn: today,
          reference: 'OGUN-1',
          expectedAmount: '40000.00',
          expectedCount: 1,
        }),
        today,
      )

      await reverse(tx, w, ogun.remittanceId)

      expect((await financeOverview(await w.ctx(), {}, today)).taxesDue).toMatchObject({
        next: { authority: 'state', state: 'Ogun', amountNgn: '40000.00' },
        moreNgn: '0.00',
        lastRemittedOn: REMITTED_ON,
      })
      const { payable } = await checksAsAt(w, '2026-12-31')
      expect(payable).toMatchObject({ state: 'done' })
    }),
  )

  it('lets a payment be reversed through approval, then remits only the other', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await reverse(tx, w, w.remittanceId)

      await reverseAs({ ...w, paymentId: w.buaPayment }, w.buaPayment)
      await settle(tx)
      const next = await again(tx, w, 'NRS-ONE-LEFT', {
        expectedAmount: '500000.00',
        expectedCount: 1,
      })

      expect((await creditNotes(tx, w.org.id, next.remittanceId)).map((n) => n.number)).toEqual([3])
      const { toRemit, payable } = await checksAsAt(w, '2026-12-31')
      expect(payable).toMatchObject({ state: 'done' })
      expect(toRemit).toMatchObject({ state: 'done', amount: '0.00' })
    }),
  )

  it('emails only the new notes after the period is remitted again', T, () =>
    withRollback(async (tx) => {
      const w = await remittedWorld(tx)
      await tx.execute(sql`update contacts set email = 'accounts@vendor.example'
        where organization_id = ${w.org.id} and id in (${w.bua.id}, ${w.roofing.id})`)
      await reverse(tx, w, w.remittanceId)
      const next = await again(tx, w, 'NRS-TWO')

      const out = await w
        .client()
        .finance.taxes.emailCreditNotes({ remittanceId: next.remittanceId })

      expect(out).toMatchObject({ queued: 2, noEmail: 0, alreadySent: 0 })
      const queued = await tx.execute<{ number: number }>(sql`
        select number from wht_credit_notes where organization_id = ${w.org.id}
          and email_status = 'queued' order by number`)
      expect(queued.rows.map((r) => r.number)).toEqual([3, 4])
    }),
  )
})
