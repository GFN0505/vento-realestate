import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, auditEvents, boqItems } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { withRollback } from '@/test/db'
import { createBoqItem, keepOriginalBudgetOf } from '@/test/factories'
import { costsWorld, itemInput } from './costs.test-world'

// projects.boq.change through the real services (decision 0038): once Victoria Gardens Phase 2's
// original budget is kept, Kunle's money-moving BoQ changes wait for Olumide (the default rule:
// any amount, Owner or Admin). Funmi, an admin, is limited to Parkview, so she can't approve here.

const REASON = 'QS remeasured the blockwork'

async function world(tx: DbOrTx) {
  const w = await costsWorld(tx)
  await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
  // 18,400 bags × ₦8,600 = ₦158,240,000 in Superstructure, kept as the original budget.
  const item = await createBoqItem(tx, w.org, w.vg, { quantity: '18400', rate: '8600' })
  await keepOriginalBudgetOf(tx, w.org, w.vg)
  const approve = (requestId: string) =>
    w.as(w.org.owner).approvals.decide({ requestId, decision: 'approve' })
  return { ...w, item, approve, owner: w.as(w.org.owner) }
}

type World = Awaited<ReturnType<typeof world>>

const askQuantity = (w: World, quantity = '21000') =>
  w.client.projects.boq.updateItem({
    id: w.item.id,
    expectedVersion: 1,
    quantity,
    reason: REASON,
  })

async function itemNow(w: World) {
  const [row] = await w.tx.select().from(boqItems).where(eq(boqItems.id, w.item.id))
  return row
}

async function requestOf(w: World, id: string) {
  const [row] = await w.tx.select().from(approvalRequests).where(eq(approvalRequests.id, id))
  return row
}

describe('projects.boq.change: what waits', () => {
  it('saves a wording-only edit at once on a baselined project', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const saved = await w.client.projects.boq.updateItem({
        id: w.item.id,
        expectedVersion: 1,
        description: 'Cement 42.5R, blockwork',
        section: 'Bill No. 3: Frame',
      })
      expect(saved.waiting).toBeNull()
      expect(saved.item).toMatchObject({ description: 'Cement 42.5R, blockwork', version: 2 })
      expect(saved.summary.pending).toEqual([])
    }))

  it('runs a money change at once on a project whose original budget isn’t kept', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const added = await w.client.projects.boq.addItem(itemInput(w.pv))
      expect(added.waiting).toBeNull()
      expect(added.item?.amount).toBe('158240000.00')
    }))

  it('sends a quantity change for approval and changes nothing until then', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await askQuantity(w)
      expect(sent.waiting).toMatchObject({
        waitingOn: 'Olumide Bankole',
        notice: 'Sent to Olumide Bankole for approval',
      })
      expect(sent.item).toMatchObject({ quantity: '18400.000', version: 1 })
      expect(sent.summary.total).toBe('158240000.00')
      expect(sent.summary.pending).toEqual([
        {
          requestId: sent.waiting?.requestId,
          kind: 'edit',
          description: 'Cement 42.5R for blockwork',
          phaseId: w.vg.phaseOf('superstructure').id,
          itemId: w.item.id,
          jobId: null,
          // 2,600 more bags at ₦8,600.
          amount: '22360000.00',
          delta: '22360000.00',
          line: 'Quantity 18,400 bag → 21,000 bag',
          waitingOn: 'Olumide Bankole',
          mine: true,
        },
      ])
      const seen = await w.owner.projects.boq.list({ projectId: w.vg.id })
      expect(seen.summary.pending[0]?.mine).toBe(false)
    }))

  it('shows the approver the change, the money it moves and the budget it leaves', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await askQuantity(w)
      const detail = await w.owner.approvals.get({ id: sent.waiting?.requestId ?? '' })
      expect(detail).toMatchObject({
        title: 'Change Cement 42.5R for blockwork · Superstructure',
        canDecide: true,
        approveLabel: 'Approve the change',
        entity: { id: w.victoria.id },
      })
      expect(detail.summary.recordLabel).toBe('Victoria Gardens Phase 2')
      expect(detail.summary.amount).toEqual({
        value: '22360000.00',
        currency: 'NGN',
        ngnValue: '22360000.00',
      })
      expect(detail.summary.changes).toEqual([
        { field: 'Quantity', before: '18,400 bag', after: '21,000 bag' },
        { field: 'Amount', before: '₦158,240,000', after: '₦180,600,000' },
        {
          field: 'Budget (original ₦158,240,000)',
          before: '₦158,240,000',
          after: '₦180,600,000',
        },
      ])
    }))

  it('asks why before sending, and saves nothing without it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await expect(
        w.client.projects.boq.updateItem({ id: w.item.id, expectedVersion: 1, rate: '9800' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'reason_required' } })
      const requests = await tx
        .select({ id: approvalRequests.id })
        .from(approvalRequests)
        .where(eq(approvalRequests.organizationId, w.org.id))
      expect(requests).toEqual([])
    }))

  it('refuses any other change to the item while one waits', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await askQuantity(w)
      const refusal = {
        code: 'CONFLICT',
        data: { reason: 'waiting_for_approval', requestId: sent.waiting?.requestId },
      }
      await expect(
        w.client.projects.boq.updateItem({ id: w.item.id, expectedVersion: 1, section: 'B3' }),
      ).rejects.toMatchObject(refusal)
      await expect(
        w.client.projects.boq.removeItem({ id: w.item.id, expectedVersion: 1, reason: REASON }),
      ).rejects.toMatchObject(refusal)
    }))
})

describe('projects.boq.change: deciding', () => {
  it('applies the change when the owner approves, with who approved in the audit', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await askQuantity(w)
      const requestId = sent.waiting?.requestId ?? ''
      expect(await w.approve(requestId)).toMatchObject({ ran: true })
      expect(await itemNow(w)).toMatchObject({ quantity: '21000.000', amount: '180600000.00' })
      const after = await w.client.projects.boq.list({ projectId: w.vg.id })
      expect(after.summary).toMatchObject({
        total: '180600000.00',
        originalTotal: '158240000.00',
        pending: [],
      })
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.boq.item_changed'),
          ),
        )
      expect(event?.metadata).toMatchObject({
        change: 'edited',
        approvalRequestId: requestId,
        approvedBy: [{ name: 'Olumide Bankole', position: 1 }],
      })
    }))

  it('expires the request when the item changed since it was asked', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await askQuantity(w)
      // A write that skipped the service (only one can, here): the item isn't what was asked.
      await tx
        .update(boqItems)
        .set({ description: 'Changed meanwhile', version: sql`${boqItems.version} + 1` })
        .where(eq(boqItems.id, w.item.id))
      const requestId = sent.waiting?.requestId ?? ''
      await expect(w.approve(requestId)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'approval_stale' },
      })
      expect(await requestOf(w, requestId)).toMatchObject({
        status: 'expired',
        endedReason: 'stale',
      })
      expect((await itemNow(w))?.quantity).toBe('18400.000')
    }))

  it('never lets Kunle approve his own change', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await askQuantity(w)
      await expect(
        w.client.approvals.decide({
          requestId: sent.waiting?.requestId ?? '',
          decision: 'approve',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'own_request' } })
    }))

  it('adds a new item only once approved, in the phase’s pending strip meanwhile', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const changeId = '6b1f4a52-2f4e-4d0a-9d55-1c2b3a4d5e6f'
      const input = {
        ...itemInput(w.vg, { description: 'Additional columns, Block C' }),
        unit: 'nr',
        quantity: '20',
        rate: '2500000',
        changeId,
        reason: 'Structural engineer added columns',
      }
      const sent = await w.client.projects.boq.addItem(input)
      expect(sent.item).toBeNull()
      expect(sent.summary.pending).toMatchObject([
        {
          kind: 'add',
          description: 'Additional columns, Block C',
          phaseId: w.vg.phaseOf('superstructure').id,
          amount: '50000000.00',
          delta: '50000000.00',
          line: null,
        },
      ])
      const detail = await w.owner.approvals.get({ id: sent.waiting?.requestId ?? '' })
      expect(detail.summary.title).toBe('Add Additional columns, Block C · Superstructure')
      // A retry from the phone finds the same request waiting.
      await expect(w.client.projects.boq.addItem(input)).rejects.toMatchObject({
        data: { reason: 'approval_pending', requestId: sent.waiting?.requestId },
      })
      await w.approve(sent.waiting?.requestId ?? '')
      const after = await w.client.projects.boq.list({ projectId: w.vg.id })
      expect(after.summary.total).toBe('208240000.00')
      expect(after.items.map((i) => i.description)).toContain('Additional columns, Block C')
    }))

  it('removes an item only once approved', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await w.client.projects.boq.removeItem({
        id: w.item.id,
        expectedVersion: 1,
        reason: 'Moved to the Parkview BoQ',
      })
      expect(sent).toMatchObject({ removed: null, summary: { total: '158240000.00' } })
      expect(sent.summary.pending).toMatchObject([
        { kind: 'remove', description: 'Cement 42.5R for blockwork', delta: '-158240000.00' },
      ])
      const detail = await w.owner.approvals.get({ id: sent.waiting?.requestId ?? '' })
      expect(detail.summary.title).toBe('Remove Cement 42.5R for blockwork · Superstructure')
      await w.approve(sent.waiting?.requestId ?? '')
      expect(await itemNow(w)).toBeUndefined()
    }))
})
