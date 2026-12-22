import { addDays } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { TODAY } from '../sales.test-world'
import { salesRescheduleWorld } from './reschedule.test-world'

// What a sale shows of its reschedules (Sales slice 8 plan §5, §8): *Earlier schedules* from the
// records (newest first, struck rows with what was paid, who asked and approved), a request's
// frozen *Now* and *New* rows for the approval detail, and the sale's Activity with the folded
// request lines and **Ask again** facts.

const T = { timeout: 30_000 }
const NEXT = addDays(TODAY, 30)

describe('sales.reschedules.history', T, () => {
  it('lists each replaced version, newest first, with its rows as they stood', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT, '1000000.00'])
      const first = await w.ask(sub, { months: 12, nextDueOn: NEXT, reason: 'catching_up' })
      await w.approved(first.requestId)
      const second = await w.ask(sub, { months: 6, nextDueOn: NEXT })
      await w.approved(second.requestId, w.bola.user)
      const viewer = await createMember(tx, w.org, { role: 'viewer', name: 'Vera Viewer' })
      const { items } = await w.client(viewer.user).client.sales.reschedules.history({
        subscriptionId: sub,
      })
      expect(items.map((i) => [i.version, i.months, i.approvedBy, i.askedBy])).toEqual([
        [2, 12, ['Bola Ade'], 'Grace Umeh'],
        [1, 24, ['Aisha Bello'], 'Grace Umeh'],
      ])
      expect(items[0]?.firstDueOn).toBe(NEXT)
      expect(items[1]).toMatchObject({
        replacedOn: TODAY,
        reason: 'catching_up',
        note: 'Buyer asked for more time after a bad quarter',
        currency: 'NGN',
      })
      // Version 1: deposit and 24 instalments, instalment 2 part paid.
      expect(items[1]?.rows).toHaveLength(25)
      expect(items[1]?.rows[2]).toMatchObject({
        label: 'Instalment 2',
        amount: INSTALMENT,
        paid: '1000000.00',
        part: false,
        status: 'partially_paid',
      })
      // Version 2 carried the split: its part row is marked.
      expect(items[0]?.rows.filter((r) => r.part).map((r) => [r.label, r.paid])).toEqual([
        ['Instalment 2', '1000000.00'],
      ])
    }))
})

describe('sales.reschedules.requestView', T, () => {
  it('shows the frozen Now and New rows, for Sales view or Finance view', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT, '1000000.00'])
      const asked = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      const view = await w.client(w.aisha.user).client.sales.reschedules.requestView({
        requestId: asked.requestId,
      })
      expect(view).toMatchObject({
        status: 'pending',
        subscriptionId: sub,
        inputs: { months: 12, nextDueOn: NEXT },
        reason: 'more_time',
        currency: 'NGN',
        rate: null,
        totals: { months: 12, balance: '56020833.00', startNumber: 3 },
      })
      expect(view.now).toHaveLength(25)
      expect(view.new[0]).toMatchObject({ label: 'Instalment 2', part: true, amount: '1000000.00' })
      expect(view.new).toHaveLength(13)
      // Money moving after it was asked doesn't change what approvers see.
      await w.pay(sub, '50000.00')
      const again = await w.client(w.aisha.user).client.sales.reschedules.requestView({
        requestId: asked.requestId,
      })
      expect(again.now).toEqual(view.now)
    }))

  it('answers not found for another action’s request', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { receiptIds } = await w.partPaid('A-02', [INSTALMENT])
      const reversal = await w.client(w.org.owner).client.finance.receipts.reverse({
        id: receiptIds[0] ?? '',
        reason: 'wrong_amount',
        note: 'Typed the wrong amount',
      })
      if (reversal.status !== 'pending') throw new Error('expected a reversal request')
      await expect(
        w.client(w.aisha.user).client.sales.reschedules.requestView({
          requestId: reversal.requestId,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('sales.subscriptions.activity', T, () => {
  it('folds asked and approved into the reschedule’s own lines, and keeps an expiry with its note', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const expired = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      await w.pay(sub, '100000.00')
      await expect(w.approve(w.aisha.user, expired.requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      const done = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      await w.approved(done.requestId)
      const viewer = await createMember(tx, w.org, { role: 'viewer', name: 'Vera Viewer' })
      const page = await w.client(viewer.user).client.sales.subscriptions.activity({
        id: sub,
        page: 1,
        pageSize: 50,
      })
      const actions = page.items.map((i) => i.action)
      expect(actions).not.toContain('approval.requested')
      expect(actions).not.toContain('approval.approved')
      const rescheduled = page.items.find((i) => i.action === 'sales.schedule.rescheduled')
      expect(rescheduled?.what).toMatch(
        /^Payment plan rescheduled · 12 months from \d{1,2} \w{3} \d{4} · approved by Aisha Bello$/,
      )
      expect(
        page.items.filter((i) => i.action === 'sales.schedule.reschedule_requested'),
      ).toHaveLength(2)
      const ended = page.items.find((i) => i.action === 'approval.expired')
      expect(ended?.approval).toEqual({
        requestId: expired.requestId,
        actionKey: 'sales.schedule.reschedule',
        note: 'A payment landed after this was asked. Ask again.',
      })
      expect(page.total).toBe(page.items.length)
    }))
})
