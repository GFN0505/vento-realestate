import { addDays, RESCHEDULE_WORDS, staleMessage } from '@vento/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expireDue } from '@/approvals/engine'
import { approvalRequests, auditEvents } from '@/db/schema'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { TODAY } from '../sales.test-world'
import { type SalesRescheduleWorld, salesRescheduleWorld } from './reschedule.test-world'

// What expires a waiting reschedule (Sales slice 8 plan §8 *Expiry*, spec *What expires a
// waiting request*): checked when someone next approves it, in the same transaction. Each expires
// it with its note, leaves the sale exactly as it was, and the request reads `expired`; the
// engine's 7 days expire it otherwise.

const T = { timeout: 30_000 }
const NEXT = addDays(TODAY, 30)
const W = RESCHEDULE_WORDS.expired

afterEach(() => {
  vi.useRealTimers()
})

/** A waiting request on a sale with its deposit and instalment 1 paid. */
async function waiting(w: SalesRescheduleWorld, o: { nextDueOn?: string } = {}) {
  await w.rule()
  const { sub, receiptIds } = await w.partPaid('A-02', [INSTALMENT])
  const asked = await w.ask(sub, { months: 12, nextDueOn: o.nextDueOn ?? NEXT })
  return { sub, receiptIds, requestId: asked.requestId, rows: await w.rows(sub) }
}

/** The note of the request's `approval.expired` event (what the inbox and Activity show). */
async function expiredNote(w: SalesRescheduleWorld, requestId: string) {
  const [expired] = await w.tx
    .select({ metadata: auditEvents.metadata })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.action, 'approval.expired'),
        sql`${auditEvents.metadata}->>'approvalRequestId' = ${requestId}`,
      ),
    )
    .orderBy(desc(auditEvents.createdAt))
  expect(expired?.metadata).toMatchObject({ endedReason: 'stale' })
  return (expired?.metadata as { note?: string } | null)?.note
}

/** Approving refuses as stale; the request is expired with `note`; the rows are untouched. */
async function expectExpired(
  w: SalesRescheduleWorld,
  t: { sub: string; requestId: string },
  note: string,
) {
  await expect(w.approve(w.aisha.user, t.requestId)).rejects.toMatchObject({
    code: 'CONFLICT',
    data: { reason: 'approval_stale' },
  })
  expect(await w.request(t.requestId)).toMatchObject({ status: 'expired', endedReason: 'stale' })
  expect(await expiredNote(w, t.requestId)).toBe(note)
  expect(await w.records(t.sub)).toEqual([])
  expect(
    (await w.rows(t.sub)).filter((r) => r.voidReason === 'rescheduled' || r.rescheduleId),
  ).toEqual([])
}

describe('a waiting reschedule expires when approved after', T, () => {
  it('a receipt by transfer', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      await w.pay(t.sub, '100000.00')
      await expectExpired(w, t, W.paymentLanded)
    }))

  it('cash held for AML review', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      const r = await w.record(w.tunde.user, t.sub, '6000000.00', {
        method: 'cash',
        reference: 'CASH-1',
        email: false,
      })
      expect(r.held).toBe(true)
      await expectExpired(w, t, W.paymentLanded)
    }))

  it('an approved reversal (asked for while it waited)', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      await w.reverse(t.receiptIds[0] ?? '')
      await expectExpired(w, t, W.paymentLanded)
    }))

  it('its next due date passed', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w, { nextDueOn: TODAY })
      // The approver comes back tomorrow (Lagos noon, so the day is certain).
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${addDays(TODAY, 1)}T11:00:00Z`) })
      await expectExpired(w, t, W.startPassed(TODAY))
    }))

  it('the sale was paid in full', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      await w.pay(t.sub, (await w.moneyOf(t.sub)).balance)
      expect(await w.status(t.sub)).toBe('completed')
      await expectExpired(w, t, W.paymentLanded)
    }))

  it('another reschedule was recorded meanwhile (forced through SQL)', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      const s = await w.saleOf(t.sub)
      // Test-only: a record no request made, past every guard, so only the count moved.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`insert into schedule_reschedules (organization_id, entity_id,
          subscription_id, from_version, to_version, months, next_due_on, reason, note, currency,
          received, balance, amount_ngn, replaced_months, rows_before, rows_after,
          requested_by_user_id, approval_request_id, approved_by)
        values (${w.org.id}, ${s.entityId}, ${t.sub}, 1, 2, 12, ${NEXT}, 'other', 'Forced',
          'NGN', 1, 1, 1, 24, '[]', '[]', ${w.grace.user.id}, ${t.requestId}, '[]')`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(w.approve(w.aisha.user, t.requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      expect(await w.request(t.requestId)).toMatchObject({ status: 'expired' })
      expect(await expiredNote(w, t.requestId)).toBe(W.versionChanged)
      expect(await w.rows(t.sub)).toEqual(t.rows)
    }))

  it('the engine’s 7 days', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      expect(await expireDue(tx, new Date(Date.now() + 8 * 86_400_000), w.org.id)).toBe(1)
      expect(await w.request(t.requestId)).toMatchObject({
        status: 'expired',
        endedReason: 'timeout',
      })
      expect(await w.rows(t.sub)).toEqual(t.rows)
      // Ask again: the expired request's inputs fill the sheet.
      const again = await w.start(w.grace.user, t.sub, t.requestId)
      expect(again.again).toMatchObject({ months: 12, nextDueOn: NEXT })
      expect(again.blockers).toEqual([])
    }))
})

describe('what Activity shows of an expiry (security L1)', T, () => {
  it('a reversal waiting expires it in neutral words: no receipt, reversal or AML for a Viewer', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      const reversal = await w.client(w.org.owner).client.finance.receipts.reverse({
        id: t.receiptIds[0] ?? '',
        reason: 'wrong_amount',
        note: 'Typed the wrong amount',
      })
      if (reversal.status !== 'pending') throw new Error('expected a reversal request')
      await expectExpired(w, t, W.somethingChanged)
      const viewer = await createMember(tx, w.org, { role: 'viewer', name: 'Vera Viewer' })
      const page = await w.client(viewer.user).client.sales.subscriptions.activity({
        id: t.sub,
        page: 1,
        pageSize: 50,
      })
      const expired = page.items.find((i) => i.action === 'approval.expired')
      expect(expired?.approval?.note).toBe(
        'Something changed on this sale after it was asked. Ask again.',
      )
      const shown = JSON.stringify(page.items)
      expect(shown).not.toMatch(/RCT-\d+/)
      expect(shown).not.toMatch(/reversal|AML/i)
    }))
})

describe('what the approval detail says of a stale expiry', T, () => {
  it('a reschedule expired by a receipt reads its own note, not the generic line', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      await w.pay(t.sub, '100000.00')
      await expectExpired(w, t, W.paymentLanded)
      const detail = await w.client(w.grace.user).client.approvals.get({ id: t.requestId })
      expect(detail).toMatchObject({ status: 'expired', endedReason: 'stale' })
      expect(detail.endedNote).toBe('A payment landed after this was asked. Ask again.')
    }))

  it('a reversal still waiting for approval expiring it reads the neutral note', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      await w.client(w.org.owner).client.finance.receipts.reverse({
        id: t.receiptIds[0] ?? '',
        reason: 'wrong_amount',
        note: 'Typed the wrong amount',
      })
      await expectExpired(w, t, W.somethingChanged)
      const detail = await w.client(w.grace.user).client.approvals.get({ id: t.requestId })
      expect(detail.endedNote).toBe(W.somethingChanged)
    }))

  it('an approved reversal expiring it reads that a payment landed', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      await w.reverse(t.receiptIds[0] ?? '')
      await expectExpired(w, t, W.paymentLanded)
      const detail = await w.client(w.grace.user).client.approvals.get({ id: t.requestId })
      expect(detail.endedNote).toBe(W.paymentLanded)
    }))

  it('an ending expired by a receipt keeps the generic stale line', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const requestId = await w.askEnd(sub, 'cancelled')
      await w.pay(sub, '100000.00')
      await w.approve(w.aisha.user, requestId)
      await expect(w.approve(w.org.owner, requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      // The ending stored its own note on the event; the detail still reads the generic line.
      expect((await w.audits('approval.expired', sub))[0]?.metadata).toMatchObject({
        note: expect.any(String),
      })
      const detail = await w.client(w.grace.user).client.approvals.get({ id: requestId })
      expect(detail).toMatchObject({ status: 'expired', endedReason: 'stale' })
      expect(detail.endedNote).toBe(staleMessage(detail.summary.recordLabel))
    }))
})

describe('a reschedule past its 7 days, before the daily sweep', T, () => {
  /**
   * Test-only: the request is waiting with its 7 days run out and no sweep since. Called again
   * after a read that swept it, so each path is shown sweeping on its own.
   */
  async function lapse(w: SalesRescheduleWorld, requestId: string) {
    await w.tx.execute(sql`set local session_replication_role = replica`)
    await w.tx
      .update(approvalRequests)
      .set({
        status: 'pending',
        endedReason: null,
        decidedAt: null,
        expiresAt: sql`now() - interval '1 minute'`,
      })
      .where(eq(approvalRequests.id, requestId))
    await w.tx.execute(sql`set local session_replication_role = origin`)
  }

  const expiredByTime = (w: SalesRescheduleWorld, requestId: string) =>
    expect(w.request(requestId)).resolves.toMatchObject({
      status: 'expired',
      endedReason: 'timeout',
    })

  it('start shows no blocker, and Ask again fills from it', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      await lapse(w, t.requestId)
      const s = await w.start(w.grace.user, t.sub, t.requestId)
      expect(s.blockers).toEqual([])
      expect(s.again).toMatchObject({ months: 12, nextDueOn: NEXT })
      await expiredByTime(w, t.requestId)
    }))

  it('a new request goes through instead of being refused as waiting', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const t = await waiting(w)
      const input = w.inputFrom(await w.start(w.grace.user, t.sub), { months: 6 })
      await lapse(w, t.requestId)
      const asked = await w.client(w.grace.user).client.sales.reschedules.request(input)
      expect(asked.requestId).not.toBe(t.requestId)
      await expiredByTime(w, t.requestId)
    }))

  it('ending lists no reschedule waiting, and sends for approval', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.setTerms({ percent: '10.00', clause: '9.1' }, { percent: '15.00', clause: '9.2' })
      const t = await waiting(w)
      await lapse(w, t.requestId)
      const grace = w.client(w.grace.user).client
      const q = await grace.sales.subscriptions.endQuote({
        subscriptionId: t.sub,
        kind: 'cancelled',
      })
      expect(q.blockers.map((b) => b.reason)).not.toContain('reschedule_waiting')
      await expiredByTime(w, t.requestId)
      await lapse(w, t.requestId)
      await expect(w.askEnd(t.sub, 'cancelled')).resolves.toEqual(expect.any(String))
    }))
})
