import { addDays, askActionRule, askHistoryWhat } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { recordAudit } from '@/modules/audit/audit.service'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createMember,
  createOrganization,
  createUnits,
  createUnitType,
} from '@/test/factories'
import { salesRescheduleWorld } from './reschedule/reschedule.test-world'
import { salesWorld, TODAY } from './sales.test-world'
import { subscriptionTarget } from './subscription-access'
import { subscriptionActivity, subscriptionActivityRows } from './subscription-activity.service'
import { unitActivity, unitActivityRows } from './unit-activity.service'

// Ask brick 2 (plan §11 *Parity*): the rows seam is what the Activity page shows. Same events,
// same order, same who; and Ask's allowlisted words equal the page's for every action the world
// writes, so a new action or a label that starts reading a new key fails here first.

const T = { timeout: 60_000 }
const NEXT = addDays(TODAY, 30)
const FIRST_PAGE = { page: 1, pageSize: 50 }
const ALL = { limit: 50, offset: 0 }

/** Actions whose page words read metadata Ask drops; none today. */
const WORDS_DIFFER: ReadonlySet<string> = new Set()

describe('subscriptionActivityRows', T, () => {
  it("is the sale's Activity page, and Ask's words match the page's", () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      await w.rule()
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const expired = await w.ask(sub, { months: 12, nextDueOn: NEXT })
      await w.pay(sub, '100000.00')
      await expect(w.approve(w.aisha.user, expired.requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      const rejected = await w.ask(sub, { months: 6, nextDueOn: NEXT })
      await w.client(w.aisha.user).client.approvals.decide({
        requestId: rejected.requestId,
        decision: 'reject',
        comment: 'Call Adaeze Okonkwo on 0803 123 4567 first',
      })
      const cancelled = await w.ask(sub, { months: 9, nextDueOn: NEXT })
      await w.client(w.grace.user).client.approvals.cancel({ id: cancelled.requestId })
      await w.approved((await w.ask(sub, { months: 18, nextDueOn: NEXT })).requestId)

      const viewer = await createMember(tx, w.org, { role: 'viewer', name: 'Vera Viewer' })
      const ctx = await contextFor(tx, viewer.user, w.org)
      const page = await subscriptionActivity(ctx, { id: sub, ...FIRST_PAGE })
      const { rows, total } = await subscriptionActivityRows(ctx, { id: sub, ...ALL })

      expect(total).toBe(page.total)
      expect(rows.map((r) => r.id)).toEqual(page.items.map((i) => i.id))
      expect(rows.map((r) => [r.at.toISOString(), r.actor, r.action])).toEqual(
        page.items.map((i) => [i.at, i.actor, i.action]),
      )
      for (const [i, r] of rows.entries()) {
        expect(askActionRule('sale', r.action), r.action).not.toBeNull()
        if (WORDS_DIFFER.has(r.action)) continue
        expect(askHistoryWhat('sale', r.action, r.metadata), r.action).toBe(page.items[i]?.what)
      }
      expect(rows.map((r) => r.action)).toEqual(
        expect.arrayContaining([
          'sales.schedule.rescheduled',
          'approval.expired',
          'approval.rejected',
          'approval.cancelled',
        ]),
      )
    }))

  it('narrows to Lagos days and pages like the page, and is not found outside scope', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const ctx = await contextFor(tx, w.grace.user, w.org)
      const all = await subscriptionActivityRows(ctx, { id: sub, ...ALL })
      expect(all.total).toBeGreaterThan(1)
      const today = await subscriptionActivityRows(ctx, { id: sub, ...ALL, from: TODAY, to: TODAY })
      expect(today.rows.map((r) => r.id)).toEqual(all.rows.map((r) => r.id))
      const later = { from: addDays(TODAY, 1), to: addDays(TODAY, 2) }
      expect(await subscriptionActivityRows(ctx, { id: sub, ...ALL, ...later })).toEqual({
        rows: [],
        total: 0,
      })
      const earlier = { from: addDays(TODAY, -3), to: addDays(TODAY, -1) }
      expect((await subscriptionActivityRows(ctx, { id: sub, ...ALL, ...earlier })).total).toBe(0)
      const first = await subscriptionActivityRows(ctx, { id: sub, limit: 1, offset: 0 })
      expect(first).toEqual({ rows: all.rows.slice(0, 1), total: all.total })

      const kemi = await createMember(tx, w.org, { role: 'sales', entityIds: [w.parkview.id] })
      const limited = await contextFor(tx, kemi.user, w.org)
      await expect(subscriptionActivityRows(limited, { id: sub, ...ALL })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const other = await createOrganization(tx)
      const outsider = await contextFor(tx, other.owner, other)
      await expect(subscriptionActivityRows(outsider, { id: sub, ...ALL })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
  it('hides opened signed contracts without Compliance view, on the page and for Ask alike', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sub } = await w.partPaid('A-02', [INSTALMENT])
      const s = await w.saleOf(sub)
      await recordAudit(tx, {
        organizationId: w.org.id,
        action: 'sales.contract.link_issued',
        actor: { userId: w.grace.user.id, name: 'Grace Umeh' },
        target: subscriptionTarget(s),
        metadata: { versionNo: 1 },
      })
      // Facility: Sales view, no Compliance view.
      const facility = await createMember(tx, w.org, { role: 'facility', name: 'Femi Facility' })
      const viewer = await createMember(tx, w.org, { role: 'viewer', name: 'Vera Viewer' })
      for (const [who, sees] of [
        [facility, false],
        [viewer, true],
      ] as const) {
        const ctx = await contextFor(tx, who.user, w.org)
        const page = await subscriptionActivity(ctx, { id: sub, ...FIRST_PAGE })
        const { rows, total } = await subscriptionActivityRows(ctx, { id: sub, ...ALL })
        expect(rows.map((r) => r.id)).toEqual(page.items.map((i) => i.id))
        expect(total).toBe(page.total)
        const opened = rows.some((r) => r.action === 'sales.contract.link_issued')
        expect(opened, who.user.name).toBe(sees)
        expect(page.items.some((i) => i.action === 'sales.contract.link_issued')).toBe(sees)
      }
    }))
})

describe('unitActivityRows', T, () => {
  it("is the unit's Activity page, and Ask's words match the page's", () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const { units } = await createUnits(tx, w.org, w.vg, { type, numbers: ['A-14'] })
      const unitId = units[0]?.id ?? ''
      const grace = w.as(w.grace.user)
      await grace.sales.units.setReleased({ ids: [unitId], released: false })
      await grace.sales.units.setReleased({ ids: [unitId], released: true })
      await grace.sales.units.update({ id: unitId, expectedVersion: 3, notes: 'Corner piece' })

      const ctx = await w.ctxOf(w.viewer.user)
      const page = await unitActivity(ctx, { id: unitId, ...FIRST_PAGE })
      const { rows, total } = await unitActivityRows(ctx, { id: unitId, ...ALL })
      expect(total).toBe(page.total)
      expect(rows.map((r) => [r.id, r.at.toISOString(), r.actor, r.action])).toEqual(
        page.items.map((i) => [i.id, i.at, i.actor, i.action]),
      )
      for (const [i, r] of rows.entries()) {
        expect(askActionRule('unit', r.action), r.action).not.toBeNull()
        expect(askHistoryWhat('unit', r.action, r.metadata), r.action).toBe(page.items[i]?.what)
      }
      expect(rows).toHaveLength(3)

      const parkviewOnly = await w.ctxOf(w.funmi.user)
      await expect(unitActivityRows(parkviewOnly, { id: unitId, ...ALL })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})
