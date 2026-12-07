import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, auditEvents, priceLists } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import {
  createApprovalRule,
  createMember,
  createPriceList,
  createUnits,
  createUnitType,
} from '@/test/factories'
import { createPriceList as draftList, sendPriceList, updatePriceList } from './price-lists.service'
import { priceListDetail } from './price-lists-read'
import { defaultPriceRule, IN_8_WEEKS, salesWorld, TODAY } from './sales.test-world'

// sales.price_list.approve through the real services (plan §6, §11): Grace drafts and sends
// Phase 3 prices; the default rule waits for Aisha (Finance). Without a rule a list is approved
// at once. Nothing changes until the last approval.

const REASON = 'Roof slab complete; comparables up 9%'

async function world(tx: DbOrTx, options: { rule?: boolean } = {}) {
  const w = await salesWorld(tx)
  if (options.rule !== false) await defaultPriceRule(tx, w.org)
  const t3 = await createUnitType(tx, w.org, w.vg)
  await createUnits(tx, w.org, w.vg, { type: t3, count: 31 })
  await createPriceList(tx, w.org, w.vg, {
    status: 'approved',
    effectiveFrom: TODAY,
    prices: [{ typeId: t3.id, price: '85000000.00' }],
  })
  const maker = await w.ctxOf(w.grace.user)
  const decide = (user: typeof w.aisha.user, requestId: string, comment?: string) =>
    w.as(user).approvals.decide({
      requestId,
      decision: comment ? 'reject' : 'approve',
      ...(comment && { comment }),
    })
  const draft = (effectiveFrom = IN_8_WEEKS) =>
    draftList(
      maker,
      {
        projectId: w.vg.id,
        name: 'Phase 3 prices',
        effectiveFrom,
        note: null,
        prices: [{ typeId: t3.id, price: '92000000.00' }],
        unitPrices: [],
        charges: [],
      },
      TODAY,
    )
  return { ...w, t3, maker, decide, draft }
}

type World = Awaited<ReturnType<typeof world>>

async function sent(w: World, effectiveFrom?: string) {
  const list = await w.draft(effectiveFrom)
  const out = await sendPriceList(
    w.maker,
    { id: list.id, expectedVersion: list.version, reason: REASON },
    TODAY,
  )
  return { list, out, requestId: out.list.waiting?.requestId ?? '' }
}

const listRow = async (w: World, id: string) =>
  (await w.tx.select().from(priceLists).where(eq(priceLists.id, id)))[0]

describe('sales.price_list.approve', () => {
  it('approves at once without a rule, audited with no approval needed', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { rule: false })
      const { out, list } = await sent(w)
      expect(out).toMatchObject({ outcome: 'approved', notice: 'Phase 3 prices approved' })
      expect(out.list).toMatchObject({
        status: 'approved',
        phase: 'scheduled',
        approvalBasis: 'no_rule',
        waiting: null,
        can: { edit: false, send: false, delete: false },
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, list.id),
            eq(auditEvents.action, 'sales.price_list.approved'),
          ),
        )
      expect(event?.metadata).toMatchObject({
        noRule: true,
        projectId: w.vg.id,
        entityId: w.victoria.id,
      })
    }))

  it('waits for Finance under the default rule, changing nothing until the last approval', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { out, list, requestId } = await sent(w)
      expect(out).toMatchObject({ outcome: 'waiting', notice: 'Sent to Aisha Bello for approval' })
      expect(out.list).toMatchObject({
        status: 'draft',
        waiting: { waitingFor: 'Aisha Bello', isOwn: true },
        can: { edit: false, send: false, delete: false },
      })
      expect((await listRow(w, list.id))?.status).toBe('draft')
      await w.decide(w.aisha.user, requestId)
      const done = await priceListDetail(w.maker, list.id, TODAY)
      expect(done).toMatchObject({
        status: 'approved',
        approvalBasis: 'rule',
        phase: 'scheduled',
        approvedBy: [{ name: 'Aisha Bello', position: 1 }],
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, list.id),
            eq(auditEvents.action, 'sales.price_list.approved'),
          ),
        )
      expect(event?.metadata).toMatchObject({
        approvedBy: [{ name: 'Aisha Bello', position: 1 }],
        approvalRequestId: requestId,
      })
    }))

  it('shows the approver the change per type and the units it reprices', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { requestId } = await sent(w)
      const detail = await w.as(w.aisha.user).approvals.get({ id: requestId })
      expect(detail).toMatchObject({
        title: 'Phase 3 prices · Victoria Gardens Phase 2',
        approveLabel: 'Approve Phase 3 prices',
        entity: { id: w.victoria.id },
      })
      const rows = Object.fromEntries(detail.summary.changes.map((c) => [c.field, c.after]))
      expect(rows).toMatchObject({
        Project: 'Victoria Gardens Phase 2 · Victoria Gardens Dev. Ltd',
        '3-bed terrace': '₦85,000,000 → ₦92,000,000 · +8.2%',
        'Available units': 'Reprices 31 available units',
      })
    }))

  it('refuses edits while waiting, and returns a rejected list to an editable draft', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { list, requestId } = await sent(w)
      const edit = {
        id: list.id,
        expectedVersion: list.version,
        name: 'Phase 3 prices',
        effectiveFrom: IN_8_WEEKS,
        note: null,
        prices: [{ typeId: w.t3.id, price: '91000000.00' }],
        unitPrices: [],
        charges: [],
      }
      await expect(updatePriceList(w.maker, edit, TODAY)).rejects.toMatchObject({
        data: { reason: 'waiting_for_approval', requestId },
      })
      await w.decide(w.aisha.user, requestId, 'Hold at 90m until the roof is done')
      const rejected = await priceListDetail(w.maker, list.id, TODAY)
      expect(rejected).toMatchObject({
        status: 'draft',
        waiting: null,
        lastDecision: {
          outcome: 'rejected',
          by: 'Aisha Bello',
          comment: 'Hold at 90m until the roof is done',
        },
        can: { edit: true },
      })
      const edited = await updatePriceList(w.maker, edit, TODAY)
      expect(edited.lastDecision).toBeNull()
    }))

  it('expires the request when the list changed after it was asked', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { list, requestId } = await sent(w)
      await tx
        .update(priceLists)
        .set({ version: sql`${priceLists.version} + 1` })
        .where(eq(priceLists.id, list.id))
      await expect(w.decide(w.aisha.user, requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      const [request] = await tx
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, requestId))
      expect(request?.status).toBe('expired')
      expect((await listRow(w, list.id))?.status).toBe('draft')
    }))

  it('moves a list approved after its date to the approval day, audited', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { list, requestId } = await sent(w, addDays(TODAY, 1))
      // The request waited past the list's date.
      await tx
        .update(priceLists)
        .set({ effectiveFrom: addDays(TODAY, -3) })
        .where(eq(priceLists.id, list.id))
      // Phase 2 is current today; take it out of the way so the moved date is free.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(priceLists)
        .set({ effectiveFrom: addDays(TODAY, -60) })
        .where(and(eq(priceLists.projectId, w.vg.id), eq(priceLists.status, 'approved')))
      await tx.execute(sql`set local session_replication_role = origin`)
      await w.decide(w.aisha.user, requestId)
      expect((await listRow(w, list.id))?.effectiveFrom).toBe(TODAY)
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, list.id),
            eq(auditEvents.action, 'sales.price_list.approved'),
          ),
        )
      expect(event).toMatchObject({
        before: { effectiveFrom: addDays(TODAY, -3) },
        after: { effectiveFrom: TODAY },
      })
      expect((await priceListDetail(w.maker, list.id, TODAY)).phase).toBe('current')
    }))

  it('expires the request when another list took its date meanwhile', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { list, requestId } = await sent(w)
      await createPriceList(tx, w.org, w.pv, { status: 'approved', effectiveFrom: IN_8_WEEKS })
      await createPriceList(tx, w.org, w.vg, {
        name: 'Phase 2b prices',
        status: 'approved',
        effectiveFrom: IN_8_WEEKS,
      })
      await expect(w.decide(w.aisha.user, requestId)).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      expect((await listRow(w, list.id))?.status).toBe('draft')
    }))

  it('never lets the maker, the drafter or an editor approve', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { rule: false })
      await createApprovalRule(tx, w.org, {
        actionKey: 'sales.price_list.approve',
        steps: [['owner', 'admin']],
      })
      const ngozi = await createMember(tx, w.org, { role: 'admin', name: 'Ngozi Eze' })
      const list = await w.draft()
      const changed = await updatePriceList(
        await w.ctxOf(w.org.owner),
        {
          id: list.id,
          expectedVersion: list.version,
          name: 'Phase 3 prices',
          effectiveFrom: IN_8_WEEKS,
          note: 'Checked against Lekki comparables',
          prices: [{ typeId: w.t3.id, price: '92000000.00' }],
          unitPrices: [],
          charges: [],
        },
        TODAY,
      )
      const out = await sendPriceList(
        w.maker,
        { id: list.id, expectedVersion: changed.version, reason: REASON },
        TODAY,
      )
      const requestId = out.list.waiting?.requestId ?? ''
      await expect(w.decide(w.org.owner, requestId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'not_eligible' },
        message: 'Drafted or changed these prices',
      })
      await w.decide(ngozi.user, requestId)
      expect((await listRow(w, list.id))?.status).toBe('approved')
    }))

  it('refuses before saving anything when nobody else can approve', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { rule: false })
      // Funmi is the only admin, and Parkview is all she sees.
      await createApprovalRule(tx, w.org, {
        actionKey: 'sales.price_list.approve',
        steps: [['admin']],
      })
      const list = await w.draft()
      await expect(
        sendPriceList(
          w.maker,
          { id: list.id, expectedVersion: list.version, reason: REASON },
          TODAY,
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'no_approver' } })
      expect((await listRow(w, list.id))?.status).toBe('draft')
      expect(
        await tx.select().from(approvalRequests).where(eq(approvalRequests.subjectId, list.id)),
      ).toEqual([])
    }))

  it('refuses a raw update to approved outside the engine (the database guard)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const list = await w.draft()
      const error = await tx
        .transaction((inner) =>
          inner.execute(sql`update price_lists set status = 'approved', approved_at = now(),
            approval_basis = 'no_rule' where id = ${list.id}`),
        )
        .catch((e: unknown) => e)
      expect(isGuardViolation(error, 'price_lists_approved_by_engine')).toBe(true)
    }))
})
