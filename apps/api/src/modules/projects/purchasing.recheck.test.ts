import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, materialRates, members, purchaseOrders } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createApprovalRule, createMember } from '@/test/factories'
import { createPo, sendPo, updatePo } from './po.service'
import { getPo } from './po-read'
import { cementPo, defaultPoRules, procurementWorld, TODAY } from './procurement.test-world'

// What the approval engine must re-check on the last approval, and who may approve (plan §7):
// a PO changed behind the engine's back, a maker who lost the right to send, approvers outside
// the PO's company, a request that was rejected or cancelled, and a rule edited meanwhile.

const REASON = 'Substructure pour next week'

async function world(tx: DbOrTx) {
  const w = await procurementWorld(tx)
  await defaultPoRules(tx, w.org)
  const maker = await w.ctxOf(w.kunle.user)
  const decide = (
    user: typeof w.aisha.user,
    requestId: string,
    decision: 'approve' | 'reject' = 'approve',
  ) =>
    w.as(user).approvals.decide({
      requestId,
      decision,
      ...(decision === 'reject' && { comment: 'Too expensive this month' }),
    })
  return { ...w, maker, decide }
}
type World = Awaited<ReturnType<typeof world>>

async function sent(w: World, quantity = '2000') {
  const po = await createPo(w.maker, cementPo(w, { quantity }), TODAY)
  const out = await sendPo(
    w.maker,
    { id: po.id, expectedVersion: po.version, reason: REASON },
    TODAY,
  )
  return { po, requestId: out.po.waiting?.requestId ?? '' }
}

const statusOf = async (w: World, id: string) =>
  (await w.tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)))[0]?.status

const requestStatus = async (w: World, id: string) =>
  (await w.tx.select().from(approvalRequests).where(eq(approvalRequests.id, id)))[0]?.status

const bumpVersion = (w: World, id: string) =>
  w.tx.execute(sql`update purchase_orders set version = version + 1 where id = ${id}`)

const currentVersion = async (w: World, id: string) =>
  (await w.tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)))[0]?.version ?? 0

const expired = { code: 'CONFLICT', data: { reason: 'approval_stale' } }

describe('a PO that changed after it was sent', () => {
  it('expires the request when its version moved behind the service, and leaves nothing approved', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { po, requestId } = await sent(w)
      await bumpVersion(w, po.id)
      await expect(w.decide(w.aisha.user, requestId)).resolves.toBeDefined()
      await expect(w.decide(w.org.owner, requestId)).rejects.toMatchObject(expired)
      expect(await requestStatus(w, requestId)).toBe('expired')
      expect(await statusOf(w, po.id)).toBe('draft')
      expect(await tx.select().from(materialRates).where(eq(materialRates.source, 'po'))).toEqual(
        [],
      )
    }))

  it('lets the maker edit and send again after an expiry, under a fresh request', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { po, requestId } = await sent(w)
      await bumpVersion(w, po.id)
      await w.decide(w.aisha.user, requestId)
      await expect(w.decide(w.org.owner, requestId)).rejects.toMatchObject(expired)
      const again = await sendPo(
        w.maker,
        { id: po.id, expectedVersion: await currentVersion(w, po.id), reason: REASON },
        TODAY,
      )
      expect(again.po.waiting?.requestId).not.toBe(requestId)
      expect(again.po.waiting?.waitingOn).toBe('Aisha Bello')
    }))

  it('expires the request when the maker lost the right to send before the last approval', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { po, requestId } = await sent(w)
      const viewerRole = w.org.roleIds.get('viewer')
      if (!viewerRole) throw new Error('no viewer role')
      await tx.update(members).set({ roleId: viewerRole }).where(eq(members.id, w.kunle.member.id))
      await w.decide(w.aisha.user, requestId)
      await expect(w.decide(w.org.owner, requestId)).rejects.toMatchObject(expired)
      expect(await statusOf(w, po.id)).toBe('draft')
    }))
})

describe('who may approve a PO', () => {
  it('refuses to send when the only approver is limited to another company', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      // Funmi is an admin of Parkview only; the rule asks an admin to approve.
      await createApprovalRule(tx, w.org, {
        actionKey: 'projects.po.approve',
        minAmount: '5000000.00',
        steps: [['admin']],
      })
      const maker = await w.ctxOf(w.kunle.user)
      const po = await createPo(maker, cementPo(w), TODAY)
      await expect(
        sendPo(maker, { id: po.id, expectedVersion: po.version, reason: REASON }, TODAY),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_approver' } })
    }))

  it('refuses to send when the only approver is limited to another project', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await createMember(tx, w.org, { role: 'admin', name: 'Ngozi Eze', projectIds: [w.pv.id] })
      await createApprovalRule(tx, w.org, {
        actionKey: 'projects.po.approve',
        minAmount: '5000000.00',
        steps: [['admin']],
      })
      const maker = await w.ctxOf(w.kunle.user)
      const po = await createPo(maker, cementPo(w), TODAY)
      await expect(
        sendPo(maker, { id: po.id, expectedVersion: po.version, reason: REASON }, TODAY),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_approver' } })
    }))

  it('does not let a viewer, Halima or a limited admin decide a request waiting on Finance', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { po, requestId } = await sent(w)
      for (const user of [w.viewer.user, w.halima.user, w.funmi.user]) {
        await expect(w.decide(user, requestId)).rejects.toMatchObject({
          code: expect.stringMatching(/^(FORBIDDEN|NOT_FOUND)$/),
        })
      }
      expect(await requestStatus(w, requestId)).toBe('pending')
      expect(await statusOf(w, po.id)).toBe('draft')
    }))

  it('does not let Finance skip the owner’s step: one approval leaves the PO a draft', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { po, requestId } = await sent(w)
      await w.decide(w.aisha.user, requestId)
      await expect(w.decide(w.aisha.user, requestId)).rejects.toBeDefined()
      expect(await statusOf(w, po.id)).toBe('draft')
      expect((await getPo(w.maker, po.id)).waiting?.waitingOn).toBe('Olumide Bankole')
    }))

  it('never lets the owner who sent the PO approve their own step', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const owner = await w.ctxOf(w.org.owner)
      const po = await createPo(owner, cementPo(w), TODAY)
      // Over ₦20m wants Finance then Owner; the only owner is the maker, so no chain exists.
      await expect(
        sendPo(owner, { id: po.id, expectedVersion: po.version, reason: REASON }, TODAY),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_approver' } })
      expect(await statusOf(w, po.id)).toBe('draft')
    }))
})

describe('a request that ended, or a rule that changed', () => {
  it('cannot be approved after it was rejected; the PO is editable and resends under a new request', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { po, requestId } = await sent(w, '600')
      await w.decide(w.aisha.user, requestId, 'reject')
      await expect(w.decide(w.aisha.user, requestId)).rejects.toBeDefined()
      expect(await statusOf(w, po.id)).toBe('draft')
      const fresh = await getPo(w.maker, po.id)
      expect(fresh.lastDecision).toMatchObject({ comment: 'Too expensive this month' })
      const edited = await updatePo(
        w.maker,
        { id: po.id, expectedVersion: fresh.version, paymentTerms: 'Cash' },
        TODAY,
      )
      const again = await sendPo(
        w.maker,
        { id: po.id, expectedVersion: edited.version, reason: REASON },
        TODAY,
      )
      expect(again.po.waiting?.requestId).not.toBe(requestId)
    }))

  it('offers Cancel request to the sender only, and drops it once the request ends', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { po, requestId } = await sent(w, '600')
      expect((await getPo(w.maker, po.id)).can.cancelRequest).toBe(true)
      const other = await getPo(await w.ctxOf(w.halima.user), po.id)
      expect(other.can).toMatchObject({ cancel: true, cancelRequest: false })
      await w.as(w.kunle.user).approvals.cancel({ id: requestId })
      expect((await getPo(w.maker, po.id)).can.cancelRequest).toBe(false)
    }))

  it('cannot be approved after the maker cancelled it, and the PO is a draft again', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { po, requestId } = await sent(w, '600')
      await w.as(w.kunle.user).approvals.cancel({ id: requestId })
      await expect(w.decide(w.aisha.user, requestId)).rejects.toBeDefined()
      expect(await statusOf(w, po.id)).toBe('draft')
      expect((await getPo(w.maker, po.id)).waiting).toBeNull()
    }))

  it('keeps the steps it was asked with when the rule is changed meanwhile', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { po, requestId } = await sent(w)
      // The threshold is raised past this PO after it was sent; the request still wants two steps.
      await tx.execute(
        sql`update approval_rules set min_amount = case when min_amount = 5000000 then 800000000 else 900000000 end
          where organization_id = ${w.org.id} and action_key = 'projects.po.approve'`,
      )
      await w.decide(w.aisha.user, requestId)
      expect(await statusOf(w, po.id)).toBe('draft')
      await w.decide(w.org.owner, requestId)
      expect(await statusOf(w, po.id)).toBe('approved')
    }))
})
