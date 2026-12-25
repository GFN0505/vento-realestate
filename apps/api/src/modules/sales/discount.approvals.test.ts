import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  approvalRequests,
  auditEvents,
  priceLists,
  reservations,
  subscriptions,
  units,
} from '@/db/schema'
import { withRollback } from '@/test/db'
import { createApprovalRule, createEncumbrance, createPriceList } from '@/test/factories'
import { TODAY } from './sales.test-world'
import { saleInput, subscribeWorld } from './subscriptions.test-world'

// sales.discount.approve through the real services (slice 3 plan §5): a discount above the
// agent's limit waits for the rule's approvers with the unit held for the buyer; approval re-runs
// the one subscription writer under the unit's lock, so a price list, plan or land that changed
// meanwhile expires the request instead of creating a stale offer.

const consistent = async (tx: Parameters<Parameters<typeof withRollback>[0]>[0], orgId: string) => {
  const { rows } = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from units u
    where u.organization_id = ${orgId} and (
      (u.status = 'reserved' and not exists (select 1 from reservations r where r.unit_id = u.id and r.status = 'active')
        and not exists (select 1 from subscriptions s where s.unit_id = u.id and s.status = 'offered'))
      or (u.status = 'available' and exists (select 1 from reservations r where r.unit_id = u.id and r.status = 'active')))`)
  return rows[0]?.n ?? -1
}

async function world(tx: Parameters<Parameters<typeof withRollback>[0]>[0]) {
  const w = await subscribeWorld(tx)
  await createApprovalRule(tx, w.org, { actionKey: 'sales.discount.approve', steps: [['owner']] })
  const grace = w.client(w.grace.user).client
  const owner = w.client(w.org.owner).client
  const ask = async (number: string, percent = '8') => {
    const out = await grace.sales.subscriptions.create(
      saleInput({
        unitId: await w.unitId(number),
        contactId: w.adaeze.id,
        priceListId: w.list.id,
        listPrice: '85000000.00',
        plan: w.plan24,
        discount: { kind: 'percent', value: percent, reason: 'repeat_buyer', note: null },
        approvalReason: 'Loyal buyer',
      }),
    )
    if (out.status !== 'pending_approval') throw new Error('expected pending')
    return out.requestId
  }
  return { ...w, grace, owner, ask }
}

const expiredAndNothingMade = async (
  tx: Parameters<Parameters<typeof withRollback>[0]>[0],
  orgId: string,
  requestId: string,
) => {
  const [req] = await tx
    .select({ status: approvalRequests.status })
    .from(approvalRequests)
    .where(eq(approvalRequests.id, requestId))
  expect(req?.status).toBe('expired')
  expect(
    await tx.select().from(subscriptions).where(eq(subscriptions.organizationId, orgId)),
  ).toHaveLength(0)
  const [hold] = await tx
    .select()
    .from(reservations)
    .where(eq(reservations.approvalRequestId, requestId))
  expect(hold?.status).not.toBe('active')
  expect(await consistent(tx, orgId)).toBe(0)
}

describe('sales.discount.approve', () => {
  it('sends a discount above the limit for approval, holds the unit, and creates it when approved', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      await createApprovalRule(tx, w.org, {
        actionKey: 'sales.discount.approve',
        steps: [['owner']],
      })
      const a02 = await w.unitId('A-02')
      const grace = w.client(w.grace.user).client
      const input = saleInput({
        unitId: a02,
        contactId: w.adaeze.id,
        priceListId: w.list.id,
        listPrice: '85000000.00',
        plan: w.plan24,
        discount: { kind: 'percent', value: '7', reason: 'repeat_buyer', note: null },
        approvalReason: 'Second unit for her family',
      })
      const out = await grace.sales.subscriptions.create(input)
      expect(out.status).toBe('pending_approval')
      if (out.status !== 'pending_approval') return
      expect(
        await tx.select().from(subscriptions).where(eq(subscriptions.organizationId, w.org.id)),
      ).toHaveLength(0)
      const [hold] = await tx
        .select()
        .from(reservations)
        .where(eq(reservations.approvalRequestId, out.requestId))
      expect(hold).toMatchObject({ status: 'active', contactId: w.adaeze.id })
      // The Subscriptions list says one is waiting; a member limited to Parkview sees none.
      expect((await grace.sales.subscriptions.list({})).waitingApproval).toBe(1)
      const funmi = w.client(w.funmi.user).client
      expect((await funmi.sales.subscriptions.list({})).waitingApproval).toBe(0)
      // Another agent can't take the unit meanwhile; the maker can't approve her own request.
      await expect(
        grace.approvals.decide({ requestId: out.requestId, decision: 'approve' }),
      ).rejects.toBeTruthy()
      const owner = w.client(w.org.owner).client
      const decided = await owner.approvals.decide({
        requestId: out.requestId,
        decision: 'approve',
      })
      // No after-commit notice for this plug-in: the engine's own notice reaches the approver.
      expect(decided).toMatchObject({ ran: true })
      expect(decided.notice).not.toMatch(/emailed/)
      expect((await grace.sales.subscriptions.list({})).waitingApproval).toBe(0)
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.unitId, a02))
      expect(sub).toMatchObject({
        status: 'offered',
        discountBasis: 'approved',
        discountAmount: '5950000.00',
        discountApprovalRequestId: out.requestId,
        salesAgentUserId: w.grace.user.id,
      })
      const [converted] = await tx
        .select()
        .from(reservations)
        .where(eq(reservations.id, hold?.id ?? ''))
      expect(converted?.status).toBe('converted')
    }))

  it('releases the hold on rejection, and expires the request when the land became blocked', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx)
      await createApprovalRule(tx, w.org, {
        actionKey: 'sales.discount.approve',
        steps: [['owner']],
      })
      const grace = w.client(w.grace.user).client
      const owner = w.client(w.org.owner).client
      const ask = async (number: string) => {
        const out = await grace.sales.subscriptions.create(
          saleInput({
            unitId: await w.unitId(number),
            contactId: w.adaeze.id,
            priceListId: w.list.id,
            listPrice: '85000000.00',
            plan: w.plan24,
            discount: { kind: 'percent', value: '8', reason: 'repeat_buyer', note: null },
            approvalReason: 'Loyal buyer',
          }),
        )
        if (out.status !== 'pending_approval') throw new Error('expected pending')
        return out.requestId
      }
      const rejected = await ask('A-02')
      await owner.approvals.decide({ requestId: rejected, decision: 'reject', comment: 'Too much' })
      const [r] = await tx
        .select()
        .from(reservations)
        .where(eq(reservations.approvalRequestId, rejected))
      expect(r).toMatchObject({ status: 'released', releasedReason: 'discount_not_approved' })
      const [a02] = await tx
        .select({ status: units.status })
        .from(units)
        .where(eq(units.id, await w.unitId('A-02')))
      expect(a02?.status).toBe('available')

      const stale = await ask('A-03')
      await createEncumbrance(tx, w.org, w.plot, { type: 'court_order', blocksSales: true })
      await expect(
        owner.approvals.decide({ requestId: stale, decision: 'approve' }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      const [req] = await tx
        .select({ status: approvalRequests.status })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, stale))
      expect(req?.status).toBe('expired')
      expect(
        await tx.select().from(subscriptions).where(eq(subscriptions.organizationId, w.org.id)),
      ).toHaveLength(0)
      expect(await consistent(tx, w.org.id)).toBe(0)
    }))

  it('expires the request when a new price list took effect while it waited', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const requestId = await w.ask('A-02')
      // Today's list becomes yesterday's and a dearer one takes effect today (test-only shortcut
      // past the approved-list guard; the real path is a second approval cycle).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(priceLists)
        .set({ effectiveFrom: sql`${TODAY}::date - 1` })
        .where(eq(priceLists.id, w.list.id))
      await tx.execute(sql`set local session_replication_role = origin`)
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [
          { typeId: w.t3.id, price: '88000000.00' },
          { typeId: w.t4.id, price: '98000000.00' },
        ],
      })
      await expect(
        w.owner.approvals.decide({ requestId, decision: 'approve' }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      await expiredAndNothingMade(tx, w.org.id, requestId)
    }))

  it('expires the request when its plan was retired while it waited, audited', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const requestId = await w.ask('A-03')
      await tx.execute(
        sql`update payment_plan_templates set retired_at = now(), retired_by_user_id = ${w.org.owner.id}, is_default = false where id = ${w.plan24.id}`,
      )
      await expect(
        w.owner.approvals.decide({ requestId, decision: 'approve' }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      await expiredAndNothingMade(tx, w.org.id, requestId)
      const trail = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            sql`${auditEvents.metadata}->>'approvalRequestId' = ${requestId}`,
          ),
        )
      expect(trail.map((t) => t.action)).toEqual(
        expect.arrayContaining(['approval.requested', 'approval.expired']),
      )
    }))

  it('sends a GBP sale for approval when its rate is over 5% off the last one (decision A)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const gbp = async (unit: string, rate: string, listPrice = '98000000.00') =>
        w.grace.sales.subscriptions.create(
          saleInput({
            unitId: await w.unitId(unit),
            contactId: w.chidi.id,
            priceListId: w.list.id,
            listPrice,
            plan: w.plan24,
            currency: 'GBP',
            fx: { rate, source: 'cbn_official', date: TODAY },
            emailLetter: false,
            approvalReason: 'The rate his bank quoted',
          }),
        )
      // No earlier rate: nothing to compare, created at once.
      const first = await gbp('C-01', '1960')
      expect(first.status).toBe('created')
      if (first.status !== 'created') return
      // 2,000 is 2.04% off 1,960: within. 2,200 is 10% off the last (2,000): approval.
      expect((await gbp('C-02', '2000')).status).toBe('created')
      const out = await gbp('A-02', '2200', '85000000.00')
      expect(out.status).toBe('pending_approval')
      if (out.status !== 'pending_approval') return
      const [request] = await tx
        .select({ summary: approvalRequests.summary })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, out.requestId))
      expect(JSON.stringify(request?.summary)).toContain('FX rate')
      const [created] = await tx
        .select({ after: auditEvents.after })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.subscription.created'),
            // Two sales were created; without this the row returned is whichever Postgres finds first.
            eq(auditEvents.targetId, first.subscription.id),
          ),
        )
      expect(created?.after).toMatchObject({ fxRate: '1960.000000', fxRateDate: TODAY })
    }))

  it("gives the buyer's earlier hold back with its own end when the discount is rejected (decision C)", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const a02 = await w.unitId('A-02')
      const hold = await w.grace.sales.reservations.create({
        unitId: a02,
        buyer: { contactId: w.adaeze.id },
      })
      const requestId = await w.ask('A-02')
      await w.owner.approvals.decide({ requestId, decision: 'reject', comment: 'Too much' })
      const [back] = await tx.select().from(reservations).where(eq(reservations.id, hold.id))
      expect(back).toMatchObject({ status: 'active', approvalRequestId: null })
      expect(back?.heldUntil.toISOString()).toBe(hold.heldUntil)
      const [u] = await tx.select({ status: units.status }).from(units).where(eq(units.id, a02))
      expect(u?.status).toBe('reserved')
      expect(await consistent(tx, w.org.id)).toBe(0)
    }))
})
