import { and, eq, like, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, boqItems } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { withRollback } from '@/test/db'
import { createBoqItem, createMember, createProject, keepOriginalBudgetOf } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { costsWorld, itemInput } from './costs.test-world'

// projects.boq.change's limits (decision 0038, the slice 4 PR 1 reviews): who may see and decide a
// change (an admin limited to one project never approves another's, security H1), what the
// approver is shown (every field, L1; a new unit waits, review 6), how many may wait (M2), what
// others are told (L6), and a retried add once it ran (L7).

const REASON = 'QS remeasured the blockwork'

async function world(tx: DbOrTx) {
  const w = await costsWorld(tx)
  await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
  const item = await createBoqItem(tx, w.org, w.vg, { quantity: '18400', rate: '8600' })
  await keepOriginalBudgetOf(tx, w.org, w.vg)
  // A second project of the same company, and an admin limited to Victoria Gardens Phase 2.
  const annex = await createProject(tx, w.org, {
    entityId: w.victoria.id,
    name: 'Victoria Gardens Annex',
    status: 'in_construction',
  })
  const annexItem = await createBoqItem(tx, w.org, annex, { quantity: '100', rate: '8600' })
  await keepOriginalBudgetOf(tx, w.org, annex)
  const ada = await createMember(tx, w.org, {
    role: 'admin',
    name: 'Ada Obi',
    projectIds: [w.vg.id],
  })
  return { ...w, item, annex, annexItem, ada, owner: w.as(w.org.owner) }
}

type World = Awaited<ReturnType<typeof world>>

/** `n` more open requests like this one, each about its own new item, without the service. */
async function copiesOf(tx: DbOrTx, requestId: string, n: number): Promise<void> {
  await tx.execute(sql`
    insert into approval_requests (organization_id, action_key, module, entity_id, project_id,
      subject_type, subject_id, payload, summary, reason, maker_member_id, maker_user_id,
      maker_name, step_count, policy, amount, currency, ngn_amount, expires_at)
    select r.organization_id, r.action_key, r.module, r.entity_id, r.project_id, r.subject_type,
      uuidv7(), r.payload, r.summary, r.reason, r.maker_member_id, r.maker_user_id, r.maker_name,
      r.step_count, r.policy, r.amount, r.currency, r.ngn_amount, r.expires_at
    from approval_requests r, generate_series(1, ${n})
    where r.id = ${requestId}`)
}

const askQuantity = (w: World, id: string, quantity = '120') =>
  w.client.projects.boq.updateItem({ id, expectedVersion: 1, quantity, reason: REASON })

describe('projects.boq.change: approvers limited to projects (security H1)', () => {
  it('keeps a change on another project of her company from an admin limited to one', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await askQuantity(w, w.annexItem.id)
      const requestId = sent.waiting?.requestId ?? ''
      expect(sent.waiting?.waitingOn).toBe('Olumide Bankole')
      const ada = w.as(w.ada.user)
      expect((await ada.approvals.list({ tab: 'waiting' })).items).toEqual([])
      await expect(ada.approvals.get({ id: requestId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(ada.approvals.decide({ requestId, decision: 'approve' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('lets her see and decide a change on her own project', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await askQuantity(w, w.item.id, '21000')
      expect(sent.waiting?.waitingOn).toBe('Ada Obi and Olumide Bankole')
      const ada = w.as(w.ada.user)
      expect((await ada.approvals.list({ tab: 'waiting' })).items).toHaveLength(1)
      await expect(
        ada.approvals.decide({ requestId: sent.waiting?.requestId ?? '', decision: 'approve' }),
      ).resolves.toMatchObject({ ran: true })
      // The approval's own events name the project (security L2).
      const events = await tx
        .select({ action: auditEvents.action, metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(eq(auditEvents.organizationId, w.org.id), like(auditEvents.action, 'approval.%')),
        )
      expect(events.map((e) => e.metadata)).toEqual([
        expect.objectContaining({ projectId: w.vg.id }),
        expect.objectContaining({ projectId: w.vg.id }),
      ])
    }))
})

describe('projects.boq.change: what the approver sees', () => {
  it('shows every field an edit changes, wording included', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await w.client.projects.boq.updateItem({
        id: w.item.id,
        expectedVersion: 1,
        description: 'Cement 42.5R, blockwork',
        section: 'Bill No. 3: Frame',
        quantity: '21000',
        reason: REASON,
      })
      const detail = await w.owner.approvals.get({ id: sent.waiting?.requestId ?? '' })
      expect(detail.summary.changes.map((c) => c.field)).toEqual([
        'Description',
        'Quantity',
        'Amount',
        'Section',
        'Budget (original ₦158,240,000)',
      ])
      const strip = await w.client.projects.boq.list({ projectId: w.vg.id })
      expect(strip.summary.pending[0]?.line).toBe('Quantity 18,400 bag → 21,000 bag and 2 more')
      expect(detail.summary.changes[3]).toEqual({
        field: 'Section',
        before: null,
        after: 'Bill No. 3: Frame',
      })
    }))

  it('sends a new unit for approval, as it moves money', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await w.client.projects.boq.updateItem({
        id: w.item.id,
        expectedVersion: 1,
        unit: 'tonne',
        reason: 'Bought by weight now',
      })
      expect(sent.item.unit).toBe('bag')
      const detail = await w.owner.approvals.get({ id: sent.waiting?.requestId ?? '' })
      expect(detail.summary.changes[0]).toEqual({
        field: 'Quantity',
        before: '18,400 bag',
        after: '18,400 tonne',
      })
    }))
})

describe('projects.boq.change: how many may wait (security M2)', () => {
  it('caps a person at 50 waiting changes on a project, and the strip at 50', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const add = (n: number) =>
        w.client.projects.boq.addItem({
          ...itemInput(w.vg, { description: `Column C${n}` }),
          reason: REASON,
        })
      const first = await add(1)
      await copiesOf(tx, first.waiting?.requestId ?? '', 49)
      await expect(add(51)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'too_many_waiting' },
      })
      const halima = w.as(w.halima.user)
      const sent = await halima.projects.boq.addItem({ ...itemInput(w.vg), reason: REASON })
      expect(sent.summary.pending).toHaveLength(50)
      expect(sent.summary.pendingTotal).toBe(51)
    }))

  it('limits BoQ changes to 30 a minute per person, across adds, edits and removals', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { client } = clientAs(tx, w.kunle.user, { rateLimit: true })
      // Refused in the service at once (NOT_FOUND), but each one counts.
      const gone = '0192f6a0-0000-7000-8000-00000000dead'
      const calls = [
        () => client.projects.boq.addItem({ ...itemInput(w.vg), projectId: gone }),
        () => client.projects.boq.updateItem({ id: gone, expectedVersion: 1, section: 'B3' }),
        () => client.projects.boq.removeItem({ id: gone, expectedVersion: 1 }),
      ]
      for (let n = 0; n < 30; n++) {
        await expect(calls[n % 3]?.()).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      await expect(calls[0]?.()).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' })
    }))
})

describe('projects.boq.change: what others are told', () => {
  it('names the waiting request only to its maker (security L6)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const sent = await askQuantity(w, w.item.id, '21000')
      const refused = await w.owner.projects.boq
        .updateItem({ id: w.item.id, expectedVersion: 1, section: 'B3' })
        .catch((error: unknown) => error)
      expect(refused).toMatchObject({ data: { reason: 'waiting_for_approval' } })
      expect(refused).not.toMatchObject({ data: { requestId: expect.anything() } })
      await expect(
        w.client.projects.boq.updateItem({ id: w.item.id, expectedVersion: 1, section: 'B3' }),
      ).rejects.toMatchObject({ data: { requestId: sent.waiting?.requestId } })
    }))

  it('answers a retried add with the item it made once approved (security L7)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const input = {
        ...itemInput(w.vg, { description: 'Additional columns, Block C' }),
        changeId: '6b1f4a52-2f4e-4d0a-9d55-1c2b3a4d5e6f',
        reason: 'Structural engineer added columns',
      }
      const sent = await w.client.projects.boq.addItem(input)
      await w.owner.approvals.decide({
        requestId: sent.waiting?.requestId ?? '',
        decision: 'approve',
      })
      const again = await w.client.projects.boq.addItem(input)
      expect(again).toMatchObject({
        waiting: null,
        item: { description: 'Additional columns, Block C' },
      })
      const items = await tx.select().from(boqItems).where(eq(boqItems.changeId, input.changeId))
      expect(items.map((i) => i.id)).toEqual([again.item?.id])
    }))
})
