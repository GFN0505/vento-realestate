import { addDays, RESCHEDULE_WORDS, subscriptionRef } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents } from '@/db/schema'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { TODAY } from '../sales.test-world'
import { salesRescheduleWorld } from './reschedule.test-world'

// Who may touch a waiting reschedule, what a refused figure looks like, and what is written when
// a request ends (Sales slice 8 plan §8: cancel, Ask again, isolation by company, overflow,
// expiry on a sale that stopped being active). Added by the tester beside the builder's tests.

const T = { timeout: 30_000 }
const NEXT = addDays(TODAY, 30)

const endedAudit = (
  tx: Parameters<Parameters<typeof withRollback>[0]>[0],
  action: string,
  id: string,
) =>
  tx
    .select({ metadata: auditEvents.metadata })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.action, action),
        sql`${auditEvents.metadata}->>'approvalRequestId' = ${id}`,
      ),
    )

describe('cancelling and asking again', T, () => {
  it('lets only the maker cancel, audits it, and frees the sale for a new request', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const asked = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      const colleague = (await createMember(tx, w.org, { role: 'sales' })).user
      await expect(
        w.client(colleague).client.approvals.cancel({ id: asked.requestId }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const stranger = await createOrganization(tx)
      await expect(
        clientAs(tx, stranger.owner).client.approvals.cancel({ id: asked.requestId }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await w.request(asked.requestId))?.status).toBe('pending')

      await w.client(w.grace.user).client.approvals.cancel({ id: asked.requestId })
      const [audit] = await endedAudit(tx, 'approval.cancelled', asked.requestId)
      expect(audit?.metadata).toMatchObject({ endedReason: 'maker' })
      expect((await w.start(w.grace.user, sub)).blockers).toEqual([])
      expect(
        (await w.client(w.grace.user).client.sales.subscriptions.get({ id: sub }))
          .pendingReschedule,
      ).toBeNull()
    }))

  it('lets a different Sales user ask again from a rejected request and send it', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const first = await w.ask(sub, { months: 18, nextDueOn: NEXT, reason: 'catching_up' })
      await w.client(w.aisha.user).client.approvals.decide({
        requestId: first.requestId,
        decision: 'reject',
        comment: 'Ask for a longer plan',
      })
      expect(await endedAudit(tx, 'approval.rejected', first.requestId)).toHaveLength(1)
      const kemi = (await createMember(tx, w.org, { role: 'sales' })).user
      const sheet = await w.start(kemi, sub, first.requestId)
      expect(sheet.again).toMatchObject({ months: 18, nextDueOn: NEXT, reason: 'catching_up' })
      const second = await w
        .client(kemi)
        .client.sales.reschedules.request(w.inputFrom(sheet, { months: 24 }))
      expect(second.requestId).not.toBe(first.requestId)
      expect((await w.request(second.requestId))?.status).toBe('pending')
    }))
})

describe('company scope on a waiting reschedule', T, () => {
  it('answers not found to a member limited to another company, on request, cancel and history', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const sent = await w.askInput(sub, { months: 12, nextDueOn: NEXT })
      const waiting = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      const kemi = await createMember(tx, w.org, { role: 'sales', entityIds: [w.parkview.id] })
      const { client } = w.client(kemi.user)
      const calls: [string, () => Promise<unknown>][] = [
        ['request', () => client.sales.reschedules.request(sent)],
        ['history', () => client.sales.reschedules.history({ subscriptionId: sub })],
        ['cancel', () => client.approvals.cancel({ id: waiting.requestId })],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect((await w.request(waiting.requestId))?.status).toBe('pending')
    }))
})

describe('a waiting reschedule on a sale that has ended meanwhile', T, () => {
  it('expires with the not-active words and leaves the rows alone', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const asked = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      const rows = await w.rows(sub)
      const number = (await w.saleOf(sub)).number
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update subscriptions set status = 'defaulted' where id = ${sub}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(w.approve(w.aisha.user, asked.requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      expect(await w.request(asked.requestId)).toMatchObject({ status: 'expired' })
      const [expired] = await endedAudit(tx, 'approval.expired', asked.requestId)
      expect(expired?.metadata).toMatchObject({
        note: RESCHEDULE_WORDS.blockers.notActive(subscriptionRef(number)),
      })
      expect(await w.rows(sub)).toEqual(rows)
      expect(await w.records(sub)).toEqual([])
    }))
})
