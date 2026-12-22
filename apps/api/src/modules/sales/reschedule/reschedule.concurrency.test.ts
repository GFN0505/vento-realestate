import { addDays } from '@vento/shared'
import { eq, inArray } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import {
  approvalRequests,
  paymentReminderRows,
  paymentReminders,
  paymentSettings,
  scheduleReschedules,
  scheduleRows,
} from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { at } from '@/modules/payments/reminders/reminders.test-world'
import { runReminders } from '@/modules/payments/reminders/run'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import { createMember, type TestUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { TODAY } from '../sales.test-world'
import { type SalesRescheduleWorld, salesRescheduleWorld } from './reschedule.test-world'

// Real commits on separate pool connections (Sales slice 8 plan §8 *Concurrency*): the approval
// takes organization → request → subscription → rows; every money path takes the subscription
// first, so a receipt, a reversal, an ending and a second request serialise with it. Exactly one
// outcome each time, and nothing deadlocks. The deferred guards run at each real commit.

const RACES = { timeout: 90_000 }
const NEXT = addDays(TODAY, 30)

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

type People = { grace: TestUser; tunde: TestUser; aisha: TestUser; bola: TestUser }

/** A committed world, built in one transaction; returns what the race needs. */
async function committed<T>(build: (w: SalesRescheduleWorld) => Promise<T>) {
  return db.transaction(async (tx) => {
    const w = await salesRescheduleWorld(tx)
    await w.rule()
    const out = await build(w)
    const people: People = {
      grace: w.grace.user,
      tunde: w.tunde.user,
      aisha: w.aisha.user,
      bola: w.bola.user,
    }
    return { orgId: w.org.id, people, out }
  })
}

const as = (orgId: string, user: TestUser) =>
  clientAs(db, user, { activeOrganizationId: orgId }).client

const approve = (orgId: string, user: TestUser, requestId: string) =>
  as(orgId, user).approvals.decide({ requestId, decision: 'approve' })

const recordsOf = (id: string) =>
  db.select().from(scheduleReschedules).where(eq(scheduleReschedules.subscriptionId, id))

const statusOf = async (id: string) =>
  (
    await db
      .select({ s: approvalRequests.status })
      .from(approvalRequests)
      .where(eq(approvalRequests.id, id))
  )[0]?.s

describe('a reschedule under concurrent requests', RACES, () => {
  it('the approval vs a receipt: approved with the receipt after it, or expired', async () => {
    const { orgId, people, out } = await committed(async (w) => {
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const asked = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      return {
        sub,
        requestId: asked.requestId,
        receipt: await w.input(sub, '100000.00', { email: false, reference: 'LATE-1' }),
      }
    })
    const results = await Promise.allSettled([
      approve(orgId, people.aisha, out.requestId),
      as(orgId, people.tunde).finance.receipts.record(out.receipt),
    ])
    const got = results.map(outcome)
    const records = await recordsOf(out.sub)
    if (got[0] === 'ok') {
      // The receipt read the new rows; the sheet it was sent from showed the old ones.
      expect(got[1]).toMatch(/^(ok|CONFLICT:\w+)$/)
      expect(records).toHaveLength(1)
    } else {
      expect(got).toEqual(['CONFLICT:approval_stale', 'ok'])
      expect(records).toEqual([])
      expect(await statusOf(out.requestId)).toBe('expired')
    }
  })

  it('two approvers at once: one approves, the other is told it was decided', async () => {
    const { orgId, people, out } = await committed(async (w) => {
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const asked = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      return { sub, requestId: asked.requestId }
    })
    const results = await Promise.allSettled([
      approve(orgId, people.aisha, out.requestId),
      approve(orgId, people.bola, out.requestId),
    ])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:approval_decided', 'ok'])
    expect(await recordsOf(out.sub)).toHaveLength(1)
  })

  it('two salespeople ask at once: one waits, the other is refused', async () => {
    const { orgId, people, out } = await committed(async (w) => {
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const kemi = await createMember(w.tx, w.org, { role: 'sales', name: 'Kemi Sales' })
      return {
        sub,
        kemi: kemi.user,
        input: await w.askInput(sub, { months: 12, nextDueOn: NEXT }),
      }
    })
    const results = await Promise.allSettled([
      as(orgId, people.grace).sales.reschedules.request(out.input),
      as(orgId, out.kemi).sales.reschedules.request(out.input),
    ])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:approval_pending', 'ok'])
  })

  it('the approval vs an ending asked at once: the reschedule lands, the ending is refused', async () => {
    const { orgId, people, out } = await committed(async (w) => {
      await w.setTerms({ percent: '10.00', clause: '9.1' }, { percent: '15.00', clause: '9.2' })
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const asked = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      const q = await w.client(w.grace.user).client.sales.subscriptions.endQuote({
        subscriptionId: sub,
        kind: 'cancelled',
      })
      return {
        sub,
        requestId: asked.requestId,
        end: {
          subscriptionId: sub,
          expectedVersion: q.version,
          kind: 'cancelled' as const,
          reason: 'buyer_asked' as const,
          note: 'The buyer asked to cancel',
          effectiveOn: TODAY,
          expectedReceived: q.received,
          keptOverride: null,
        },
      }
    })
    const results = await Promise.allSettled([
      approve(orgId, people.aisha, out.requestId),
      as(orgId, people.grace).sales.subscriptions.end(out.end),
    ])
    const got = results.map(outcome)
    expect(got[0]).toBe('ok')
    // Ending first: the reschedule still waits. Approval first: the sale's version moved.
    expect(got[1]).toMatch(/^CONFLICT:(reschedule_waiting|stale)$/)
    expect(await recordsOf(out.sub)).toHaveLength(1)
  })

  it('the approval vs a reversal’s approval: serialised on the organization', async () => {
    const { orgId, people, out } = await committed(async (w) => {
      const { sub, receiptIds } = await w.partPaid('A-02', [INSTALMENT])
      const asked = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      // Asked while the reschedule waits: a bank recall can't wait for a sales request.
      const reversal = await w.client(w.org.owner).client.finance.receipts.reverse({
        id: receiptIds[0] ?? '',
        reason: 'wrong_amount',
        note: 'Typed the wrong amount',
      })
      if (reversal.status !== 'pending') throw new Error('expected a reversal request')
      return { sub, requestId: asked.requestId, reversalId: reversal.requestId }
    })
    const results = await Promise.allSettled([
      approve(orgId, people.aisha, out.requestId),
      approve(orgId, people.bola, out.reversalId),
    ])
    const got = results.map(outcome)
    expect(got[1]).toBe('ok')
    if (got[0] === 'ok') expect(await recordsOf(out.sub)).toHaveLength(1)
    else {
      expect(got[0]).toBe('CONFLICT:approval_stale')
      expect(await recordsOf(out.sub)).toEqual([])
    }
  })

  it('the approval vs the reminder job: no deadlock, and it reminds committed rows only', async () => {
    const { orgId, people, out } = await committed(async (w) => {
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      // Test-only: instalment 2 falls due today, so the morning run has a reminder to send.
      const second = (await w.rows(sub)).find((r) => r.instalmentNumber === 2)
      if (!second) throw new Error('no instalment 2')
      const days = Math.round((Date.parse(TODAY) - Date.parse(second.dueOn)) / 86_400_000)
      await w.shift(sub, days)
      const asked = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      await w.client(w.aisha.user).client.finance.settings.setReminders({ on: true })
      return { sub, requestId: asked.requestId, oldRow: second.id }
    })
    const mailer = createMemoryTransport()
    try {
      const results = await Promise.allSettled([
        approve(orgId, people.aisha, out.requestId),
        runReminders(db, mailer, () => at(TODAY), { organizationId: orgId }),
      ])
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
      expect(await recordsOf(out.sub)).toHaveLength(1)
      const reminded = await db
        .select({ rowId: paymentReminderRows.scheduleRowId })
        .from(paymentReminderRows)
        .innerJoin(paymentReminders, eq(paymentReminders.id, paymentReminderRows.reminderId))
        .where(eq(paymentReminders.subscriptionId, out.sub))
      // Either the run went first and reminded instalment 2 as it stood (since replaced), or the
      // approval went first and nothing is due for 30 days. Never a row the approval was writing.
      expect(reminded.map((r) => r.rowId)).toEqual(reminded.length === 0 ? [] : [out.oldRow])
      if (reminded.length > 0) {
        const [row] = await db
          .select({ voidReason: scheduleRows.voidReason })
          .from(scheduleRows)
          .where(inArray(scheduleRows.id, [out.oldRow]))
        expect(row?.voidReason).toBe('rescheduled')
      }
      expect(mailer.messages).toHaveLength(reminded.length)
    } finally {
      await db
        .update(paymentSettings)
        .set({ remindersOn: false })
        .where(eq(paymentSettings.organizationId, orgId))
    }
  })
})
