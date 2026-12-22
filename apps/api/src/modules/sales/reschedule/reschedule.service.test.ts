import { addDays, addMonthsKeepDay, dueDateText } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { logger } from '@/lib/logger'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { TODAY } from '../sales.test-world'
import { requestReschedule } from './request'
import { salesRescheduleWorld } from './reschedule.test-world'

// Ask for a reschedule (Sales slice 8 plan §8 *Blockers*, *Refusals*, worked numbers): the sheet's
// read, each blocker at start and refused at request in its words, the server's own refusals, and
// Tunde's overdue sale leaving Overdue buyers once approved, with the ending quote unchanged.

const T = { timeout: 30_000 }

/** The approval's change lines, as the request stored them. */
const changesOf = (summary: unknown) =>
  (summary as { changes?: { field: string; after: string }[] } | undefined)?.changes ?? []
const NEXT = addDays(TODAY, 30)
/** Every payment after the deposit, less 30 naira: a sale with ₦30.00 left on its last row. */
const ALL_BUT_30 = '59499970.00'

describe('sales.reschedules.start', T, () => {
  it('reads the live rows with what is paid, the defaults and the money', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', [INSTALMENT, '1000000.00'])
      const s = await w.start(w.grace.user, sub)
      expect(s).toMatchObject({
        currency: 'NGN',
        rate: null,
        today: TODAY,
        received: '28979167.00',
        balance: '56020833.00',
        credit: '0.00',
        subscription: { id: sub, buyerName: 'Adaeze Okonkwo', unitNumber: 'A-02', planMonths: 24 },
        // 23 unpaid and part-paid instalments; the plan's day next.
        defaults: { months: 23, reason: 'more_time' },
        again: null,
        before: { count: 0, lastOn: null },
        blockers: [],
      })
      expect(s.subscription.contractTotal).toBe('85000000.00')
      expect(s.lines).toHaveLength(25)
      expect(s.lines[2]).toMatchObject({ label: 'Instalment 2', paid: '1000000.00' })
      expect(s.defaults.nextDueOn > TODAY).toBe(true)
    }))

  it('fills Ask again from an ended request of this sale, never a waiting one', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const asked = await w.ask(sub, { months: 18, nextDueOn: NEXT, reason: 'catching_up' })
      await expect(w.start(w.grace.user, sub, asked.requestId)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await w.client(w.grace.user).client.approvals.cancel({ id: asked.requestId })
      // Anyone with Sales edit and access may ask again (plan question 3): here the owner.
      const again = await w.start(w.org.owner, sub, asked.requestId)
      expect(again.again).toEqual({
        months: 18,
        nextDueOn: NEXT,
        reason: 'catching_up',
        note: 'Buyer asked for more time after a bad quarter',
      })
      const { sub: other } = await w.partPaid('A-03', [INSTALMENT])
      await expect(w.start(w.grace.user, other, asked.requestId)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('reschedule blockers, at start and refused at request', T, () => {
  it('not active: an offer, a completed sale and an ended one', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const offered = await w.offer('A-03')
      const { sub: done } = await w.partPaid('A-02', ['59500000.00'])
      // A-01 is the corner plot at ₦90,000,000.
      const { sub: ended } = await w.partPaid('A-01', [INSTALMENT])
      await w.end(ended, 'cancelled')
      for (const sub of [offered, done, ended]) {
        const s = await w.start(w.grace.user, sub)
        expect(s.blockers.map((b) => b.reason)).toEqual(['not_active'])
        await expect(w.ask(sub, { months: 12, nextDueOn: NEXT })).rejects.toMatchObject({
          code: 'CONFLICT',
          data: { reason: 'not_active' },
          message: expect.stringMatching(/^SUB-\d{4} isn't active any more\.$/),
        })
      }
    }))

  it('nothing left, only fees left, and the deposit unpaid after a reversal', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      await w.addCharges([{ name: 'Survey fee', amount: '250000.00', due: 'with_last_instalment' }])
      const { sub: fees } = await w.partPaid('A-02', ['59500000.00'])
      // Oldest due first paid the fee before the last instalment's rest. Test-only: that ₦250,000
      // moved onto the last instalment, so only the fee is left to pay.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update receipt_allocations a set amount = a.amount + f.amount
        from receipt_allocations f
        join schedule_rows fr on fr.id = f.schedule_row_id and fr.kind = 'charge'
        where f.subscription_id = ${fees} and a.receipt_id = f.receipt_id
          and a.schedule_row_id = (select l.id from schedule_rows l where l.subscription_id = ${fees}
            and l.kind = 'instalment' order by l.instalment_number desc limit 1)`)
      await tx.execute(sql`delete from receipt_allocations f using schedule_rows fr
        where fr.id = f.schedule_row_id and fr.kind = 'charge' and f.subscription_id = ${fees}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect((await w.moneyOf(fees)).balance).toBe('250000.00')
      const s = await w.start(w.grace.user, fees)
      expect(s.blockers.map((b) => b.reason)).toEqual(['only_charges_left'])
      await expect(w.ask(fees, { months: 12, nextDueOn: NEXT })).rejects.toMatchObject({
        data: { reason: 'only_charges_left' },
        message: expect.stringMatching(
          /^Only fees are left to pay on SUB-\d{4}\. There's nothing to spread over months\.$/,
        ),
      })
      const { sub, depositReceipt } = await w.partPaid('A-03', [INSTALMENT])
      await w.reverse(depositReceipt)
      expect(await w.status(sub)).toBe('active')
      await expect(w.ask(sub, { months: 12, nextDueOn: NEXT })).rejects.toMatchObject({
        data: { reason: 'deposit_unpaid' },
        message: expect.stringMatching(/^The deposit isn't fully paid on SUB-\d{4}\./),
      })
    }))

  it('nothing left on a sale whose rows are all paid', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [ALL_BUT_30])
      // The last ₦30.00 is paid: the sale completes, so the status speaks first.
      await w.pay(sub, '30.00')
      expect((await w.start(w.grace.user, sub)).blockers.map((b) => b.reason)).toEqual([
        'not_active',
      ])
    }))

  it('cash held for AML review, with the receipt to open', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const r = await w.record(w.tunde.user, sub, '6000000.00', {
        method: 'cash',
        reference: 'CASH-1',
        email: false,
      })
      expect(r.held).toBe(true)
      const s = await w.start(w.grace.user, sub)
      expect(s.blockers[0]).toMatchObject({ reason: 'cash_held', receiptId: r.receipt.id })
      await expect(w.ask(sub, { months: 12, nextDueOn: NEXT })).rejects.toMatchObject({
        data: { reason: 'cash_held', receiptId: r.receipt.id },
        message: expect.stringContaining('₦6,000,000.00 is held for AML review on this sale (RCT-'),
      })
    }))

  it('a reversal waiting, an ending waiting (default words) and a reschedule waiting', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub, receiptIds } = await w.partPaid('A-02', [INSTALMENT])
      const reversal = await w.client(w.org.owner).client.finance.receipts.reverse({
        id: receiptIds[0] ?? '',
        reason: 'wrong_amount',
        note: 'Typed the wrong amount',
      })
      if (reversal.status !== 'pending') throw new Error('expected a reversal request')
      await expect(w.ask(sub, { months: 12, nextDueOn: NEXT })).rejects.toMatchObject({
        data: { reason: 'reversal_waiting', requestId: reversal.requestId },
        message: expect.stringMatching(/^RCT-\d{4} has a reversal waiting for approval\./),
      })
      await w.client(w.org.owner).client.approvals.cancel({ id: reversal.requestId })
      // Test-only: instalments fell due, so the sale can be marked as defaulted.
      await w.shift(sub, -100)
      const ending = await w.askEnd(sub, 'defaulted')
      const s = await w.start(w.grace.user, sub)
      expect(s.blockers).toEqual([
        {
          reason: 'end_waiting',
          message: expect.stringMatching(
            /^A default is waiting for approval on SUB-\d{4}\. Decide it first\.$/,
          ),
          receiptId: null,
          requestId: ending,
        },
      ])
      await w.client(w.grace.user).client.approvals.cancel({ id: ending })
      const asked = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      await expect(w.ask(sub, { months: 12, nextDueOn: NEXT })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_pending', requestId: asked.requestId },
      })
      expect((await w.start(w.grace.user, sub)).blockers.map((b) => b.reason)).toEqual([
        'reschedule_waiting',
      ])
    }))
})

describe('sales.reschedules.request refusals', T, () => {
  it('refuses an old version, a payment that landed, and a different preview', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const s = await w.start(w.grace.user, sub)
      const ask = (o: Parameters<typeof w.inputFrom>[1]) =>
        w.client(w.grace.user).client.sales.reschedules.request(w.inputFrom(s, o))
      await expect(
        ask({ months: 12, nextDueOn: NEXT, expectedVersion: s.subscription.version + 1 }),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
      await expect(ask({ months: 12, nextDueOn: NEXT, digest: 'other' })).rejects.toMatchObject({
        data: { reason: 'schedule_changed' },
        message: expect.stringMatching(
          /^A payment landed on SUB-\d{4} while you were here\. Check the new schedule and send for approval\.$/,
        ),
      })
      await w.pay(sub, '100000.00')
      await expect(ask({ months: 12, nextDueOn: NEXT })).rejects.toMatchObject({
        data: { reason: 'schedule_changed' },
      })
      expect(await w.audits('sales.schedule.reschedule_requested', sub)).toEqual([])
    }))

  it('refuses dates outside the window and instalments too small, in the function’s words', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [ALL_BUT_30])
      const latest = addMonthsKeepDay(TODAY, 12)
      await expect(w.ask(sub, { months: 1, nextDueOn: addDays(TODAY, -1) })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'next_due_on' },
        message: 'Pick today or a later date.',
      })
      await expect(w.ask(sub, { months: 1, nextDueOn: addDays(latest, 1) })).rejects.toMatchObject({
        data: { reason: 'next_due_on' },
        message: `Pick a date by ${dueDateText(latest)}.`,
      })
      await expect(w.ask(sub, { months: 40, nextDueOn: NEXT })).rejects.toMatchObject({
        data: { reason: 'too_small' },
        message: '40 instalments are too small to round. Use fewer months.',
      })
      // The schema refuses months outside 1–60 first; the service says the same if reached.
      const ctx = await contextFor(tx, w.grace.user, w.org)
      await expect(
        requestReschedule(ctx, { ...(await w.askInput(sub, { nextDueOn: NEXT })), months: 61 }),
      ).rejects.toMatchObject({ data: { reason: 'months' }, message: 'Pick 1 to 60 months.' })
      // A Why? is needed.
      await expect(w.ask(sub, { months: 1, nextDueOn: NEXT, note: ' ' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
    }))

  it('refuses money that does not add up (credit beside a balance), logs it, saves nothing', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub, receiptIds } = await w.partPaid('A-02', [INSTALMENT])
      // Test-only: ₦1,000.00 of the receipt left unallocated, so it reads as credit.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update receipt_allocations set amount = amount - 1000
        where receipt_id = ${receiptIds[0] ?? ''}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect((await w.moneyOf(sub)).credit).toBe('1000.00')
      const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
      try {
        await expect(w.ask(sub, { months: 12, nextDueOn: NEXT })).rejects.toMatchObject({
          code: 'CONFLICT',
          data: { reason: 'money_mismatch' },
          message: "This sale's money doesn't add up. Ask Finance to check its receipts.",
        })
        expect(error).toHaveBeenCalledWith('Reschedule money mismatch', {
          organizationId: w.org.id,
          subscriptionId: sub,
        })
      } finally {
        error.mockRestore()
      }
      expect(await w.audits('sales.schedule.reschedule_requested', sub)).toEqual([])
    }))
})

describe('worked numbers end to end', T, () => {
  it('an overdue sale leaves Overdue buyers; received and the ending quote stay', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      await w.setTerms({ percent: '10.00', clause: '9.1' }, { percent: '15.00', clause: '9.2' })
      const { sub } = await w.partPaid('A-02', [INSTALMENT, INSTALMENT])
      // Test-only: the schedule moved back 100 days, so instalments 3 onwards fell due.
      await w.shift(sub, -100)
      const before = await w.moneyOf(sub)
      expect(before.overdue).not.toBeNull()
      const grace = w.client(w.grace.user).client
      const listed = async () =>
        (await grace.sales.overdue.list({ page: 1, pageSize: 50 })).items.map(
          (i) => i.subscriptionId,
        )
      expect(await listed()).toContain(sub)
      const quote = await grace.sales.subscriptions.endQuote({
        subscriptionId: sub,
        kind: 'defaulted',
      })
      const asked = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      const req = await w.request(asked.requestId)
      const overdue = changesOf(req?.summary).find((c) => c.field === 'Overdue now')
      expect(overdue?.after).toMatch(/^₦[\d,]+\.\d{2} · \d+ days · cleared by this$/)
      await w.approved(asked.requestId)
      const after = await w.moneyOf(sub)
      expect(after).toMatchObject({
        overdue: null,
        received: before.received,
        balance: before.balance,
        contractTotal: before.contractTotal,
      })
      expect(await listed()).not.toContain(sub)
      const later = await grace.sales.subscriptions.endQuote({
        subscriptionId: sub,
        kind: 'cancelled',
      })
      expect(later.received).toBe(quote.received)
      expect(later.receivedNgn).toBe(quote.receivedNgn)
    }))

  it('a second reschedule says when the first was, and numbers on', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const first = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      await w.approved(first.requestId)
      const s = await w.start(w.grace.user, sub)
      expect(s.before).toEqual({ count: 1, lastOn: TODAY })
      const second = await w.ask(sub, { months: 6, nextDueOn: NEXT })
      const req = await w.request(second.requestId)
      const changes = changesOf(req?.summary)
      expect(changes.find((c) => c.field === 'Rescheduled before')?.after).toBe(
        `once, last on ${dueDateText(TODAY)}`,
      )
      await w.approved(second.requestId, w.bola.user)
      const records = await w.records(sub)
      expect(records.map((r) => [r.fromVersion, r.toVersion, r.replacedMonths])).toEqual([
        [1, 2, 24],
        [2, 3, 12],
      ])
      expect(records[1]?.replacedFirstDueOn).toBe(NEXT)
    }))
})
