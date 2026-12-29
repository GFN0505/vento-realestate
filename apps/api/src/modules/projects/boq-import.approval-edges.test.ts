import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { cancelForLeaver, expireDue } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, boqItems, importJobRows, importJobs } from '@/db/schema'
import { formatDate } from '@/lib/format'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { withRollback } from '@/test/db'
import { createBoqItem, createImportJob, keepOriginalBudgetOf, setOverride } from '@/test/factories'
import { boqChangePlugin } from './boq-change.approvals'
import { stage } from './boq-import.test-world'
import { refreshBudgets } from './budget-writes'
import { costsWorld } from './costs.test-world'

// An import or its Undo waiting for approval when something changes before the decision (decision
// 0038, the slice 4 PR 1 reviews): what the approver sees and may read, what makes the request out
// of date, and how a waiting job is let go.

const HOUR = 3_600_000
const FILE = [
  { description: 'Bill No. 3: Frame' },
  { description: 'Extra columns', unit: 'nr', quantity: '10', rate: '1,000' },
]
/** The item row of FILE, as staged from row 7. */
const ITEM_ROW = 8

async function world(tx: DbOrTx, options: { baselined?: boolean } = {}) {
  const w = await costsWorld(tx)
  await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
  await createBoqItem(tx, w.org, w.vg, { quantity: '18400', rate: '8600' })
  if (options.baselined !== false) await keepOriginalBudgetOf(tx, w.org, w.vg)
  const owner = w.as(w.org.owner)
  const approve = (requestId: string) => owner.approvals.decide({ requestId, decision: 'approve' })
  return { ...w, owner, approve }
}

type World = Awaited<ReturnType<typeof world>>

async function ask(w: World) {
  const jobId = await stage(w.client, w.vg.id, FILE, { fileName: 'Variation 1.xlsx' })
  await w.client.projects.boqImport.check({ jobId })
  const sent = await w.client.projects.boqImport.commit({ jobId, reason: 'Variation order 1' })
  return { jobId, sent, requestId: sent.waiting?.requestId ?? '' }
}

/** An import that ran before the baseline, then the baseline kept: its Undo waits. */
async function imported(w: World) {
  const { jobId } = await ask(w)
  await keepOriginalBudgetOf(w.tx, w.org, w.vg)
  const [item] = await w.tx.select().from(boqItems).where(eq(boqItems.importJobId, jobId))
  if (!item) throw new Error('the import added nothing')
  return { jobId, item }
}

async function jobOf(w: World, id: string) {
  const [row] = await w.tx.select().from(importJobs).where(eq(importJobs.id, id))
  return row
}

/** Changes a frozen row's fixes as only a write that skipped every guard could. */
async function forceFixes(w: World, jobId: string, fixes: Record<string, unknown>) {
  await w.tx.execute(sql`set local session_replication_role = replica`)
  await w.tx
    .update(importJobRows)
    .set({ fixes })
    .where(and(eq(importJobRows.jobId, jobId), eq(importJobRows.rowNumber, ITEM_ROW)))
  await w.tx.execute(sql`set local session_replication_role = origin`)
}

const STALE = { code: 'CONFLICT', data: { reason: 'approval_stale' } }

describe('a waiting import, before the decision', () => {
  it('shows the approver each phase and the largest lines, and lets them read the rows', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId, requestId } = await ask(w)
      const detail = await w.owner.approvals.get({ id: requestId })
      expect(detail.summary.title).toBe('Import Variation 1.xlsx')
      expect(detail.summary.changes).toContainEqual(
        expect.objectContaining({ before: null, after: '1 item · ₦10,000' }),
      )
      expect(detail.summary.changes).toContainEqual({
        field: 'Largest line',
        before: null,
        after: 'Extra columns · ₦10,000',
      })
      // The job to open comes from the request itself, not the 50-long pending strip.
      expect(detail.summary.subjectRef).toEqual({
        kind: 'import_job',
        change: 'import',
        jobId,
        projectId: w.vg.id,
      })
      const subjectRef = detail.summary.subjectRef
      const ref = subjectRef?.kind === 'import_job' ? subjectRef.jobId : ''
      expect((await w.owner.projects.boqImport.rows({ jobId: ref })).total).toBe(2)
      await expect(w.as(w.halima.user).projects.boqImport.rows({ jobId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('gives its job only to its maker and approvers in the pending strip', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId } = await ask(w)
      const strip = async (user: typeof w.viewer.user) =>
        (await w.as(user).projects.boq.list({ projectId: w.vg.id })).summary.pending
      expect(await strip(w.viewer.user)).toMatchObject([{ kind: 'import', jobId: null }])
      expect(await strip(w.org.owner)).toMatchObject([{ kind: 'import', jobId }])
      expect(await strip(w.kunle.user)).toMatchObject([{ kind: 'import', jobId }])
    }))

  it('stages it again when its total changed before approval', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId, requestId } = await ask(w)
      await forceFixes(w, jobId, { typed: { quantity: '12' } })
      await expect(w.approve(requestId)).rejects.toMatchObject(STALE)
      expect(await jobOf(w, jobId)).toMatchObject({ status: 'staged', approvalRequestId: null })
    }))

  it('refuses it when money moved between phases at the same total (security L5)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId, requestId } = await ask(w)
      await forceFixes(w, jobId, { phase: 'roofing' })
      await expect(w.approve(requestId)).rejects.toMatchObject(STALE)
      expect((await jobOf(w, jobId))?.status).toBe('staged')
    }))

  it('refuses it once the organization no longer has Excel import (review 8)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId, requestId } = await ask(w)
      await setOverride(tx, w.org, { kind: 'release', key: 'platform.import', enabled: false })
      await expect(w.approve(requestId)).rejects.toMatchObject(STALE)
      expect(await w.tx.select().from(boqItems).where(eq(boqItems.importJobId, jobId))).toEqual([])
    }))

  it('stages it again when its maker leaves', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId } = await ask(w)
      const cancelled = await cancelForLeaver(tx, {
        organizationId: w.org.id,
        memberId: w.kunle.member.id,
        makerName: 'Kunle Ojo',
        actor: { userId: w.org.owner.id, name: 'Olumide Bankole' },
      })
      expect(cancelled).toBe(1)
      expect(await jobOf(w, jobId)).toMatchObject({ status: 'staged', approvalRequestId: null })
    }))

  it('shows it staged in the history once its request ran out (review 3)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId, requestId } = await ask(w)
      await tx
        .update(approvalRequests)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(approvalRequests.id, requestId))
      const history = await w.client.projects.boqImport.list({ projectId: w.vg.id })
      expect(history.items).toMatchObject([{ id: jobId, status: 'staged' }])
    }))
})

describe('a waiting Undo, before the decision', () => {
  it('is out of date once the import’s items changed, and says how long Undo lasts', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { baselined: false })
      const { jobId, item } = await imported(w)
      const sent = await w.client.projects.boqImport.undo({ jobId, reason: 'Wrong variation' })
      const requestId = sent.waiting?.requestId ?? ''
      const detail = await w.owner.approvals.get({ id: requestId })
      const job = await jobOf(w, jobId)
      expect(detail.summary).toMatchObject({
        title: 'Undo import Variation 1.xlsx',
        recordLabel: 'Victoria Gardens Phase 2',
        note: `Undo available until ${formatDate(job?.undoUntil ?? new Date())}`,
        changes: [
          { field: 'Removes', before: '1 item · ₦10,000', after: null },
          { before: '₦158,250,000', after: '₦158,240,000' },
        ],
      })
      expect(detail.summary.changes).toHaveLength(2)
      const strip = await w.client.projects.boq.list({ projectId: w.vg.id })
      expect(strip.summary.pending).toMatchObject([{ kind: 'undo', delta: '-10000.00' }])
      expect(detail.summary.subjectRef).toMatchObject({ kind: 'import_job', change: 'undo', jobId })
      await tx
        .update(boqItems)
        .set({ quantity: '12.000', amount: '12000.00', version: sql`${boqItems.version} + 1` })
        .where(eq(boqItems.id, item.id))
      await refreshBudgets(tx, { organizationId: w.org.id }, w.vg.id, [item.phaseId])
      await expect(w.approve(requestId)).rejects.toMatchObject(STALE)
      expect((await jobOf(w, jobId))?.status).toBe('imported')
    }))

  it('is out of date once the Undo’s own 7 days ran out', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { baselined: false })
      const { jobId } = await imported(w)
      const sent = await w.client.projects.boqImport.undo({ jobId, reason: 'Wrong variation' })
      const importedAt = new Date(Date.now() - 8 * 24 * HOUR)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(importJobs)
        .set({
          createdAt: new Date(importedAt.getTime() - HOUR),
          importedAt,
          undoUntil: new Date(importedAt.getTime() + 7 * 24 * HOUR),
        })
        .where(eq(importJobs.id, jobId))
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(w.approve(sent.waiting?.requestId ?? '')).rejects.toMatchObject(STALE)
      expect((await jobOf(w, jobId))?.status).toBe('imported')
    }))

  it('exposes what Undo would remove now', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { baselined: false })
      const { jobId } = await imported(w)
      const history = await w.client.projects.boqImport.list({ projectId: w.vg.id })
      expect(history.items).toMatchObject([{ id: jobId, undoTotal: '10000.00' }])
    }))
})

describe('a waiting item edit and a waiting Undo of the same import', () => {
  async function both(w: World) {
    const { jobId, item } = await imported(w)
    const edit = await w.client.projects.boq.updateItem({
      id: item.id,
      expectedVersion: 1,
      quantity: '12',
      reason: 'Two more columns',
    })
    const undo = await w.client.projects.boqImport.undo({ jobId, reason: 'Wrong variation' })
    return {
      jobId,
      item,
      editId: edit.waiting?.requestId ?? '',
      undoId: undo.waiting?.requestId ?? '',
    }
  }

  it('edit first: the item changes, and the Undo is then out of date', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { baselined: false })
      const { jobId, item, editId, undoId } = await both(w)
      await w.approve(editId)
      await expect(w.approve(undoId)).rejects.toMatchObject(STALE)
      const [now] = await tx.select().from(boqItems).where(eq(boqItems.id, item.id))
      expect(now?.quantity).toBe('12.000')
      expect((await jobOf(w, jobId))?.status).toBe('imported')
    }))

  it('Undo first: the items go, and the edit is then out of date', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { baselined: false })
      const { jobId, item, editId, undoId } = await both(w)
      await w.approve(undoId)
      await expect(w.approve(editId)).rejects.toMatchObject(STALE)
      expect(await tx.select().from(boqItems).where(eq(boqItems.id, item.id))).toEqual([])
      expect((await jobOf(w, jobId))?.status).toBe('undone')
    }))
})

describe('waiting imports and the limits', () => {
  it('leaves imports waiting for approval out of the organization’s 20 (security L3)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await ask(w)
      for (let i = 0; i < 19; i++) await createImportJob(tx, w.org, w.vg, { by: w.viewer.user })
      const halima = w.as(w.halima.user)
      await expect(stage(halima, w.vg.id, FILE)).resolves.toEqual(expect.any(String))
    }))

  it('expires the rest of a batch when one request can’t be let go (security L4)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const first = await ask(w)
      const later = await w.client.projects.boq.addItem({
        projectId: w.vg.id,
        phaseId: w.vg.phaseOf('roofing').id,
        description: 'Roof sheets',
        unit: 'nr',
        quantity: '10',
        rate: '5000',
        reason: 'Roof added',
      })
      // Both requests were made in this transaction, so they share an expiry; expireDue takes the
      // earliest first, so the import's request is made to expire a minute sooner to be the one
      // whose release fails.
      await tx
        .update(approvalRequests)
        .set({ expiresAt: sql`${approvalRequests.expiresAt} - interval '1 minute'` })
        .where(eq(approvalRequests.id, first.requestId))
      const released = vi
        .spyOn(boqChangePlugin, 'released')
        .mockRejectedValueOnce(new Error('the job is locked'))
      const after = new Date(Date.now() + 8 * 24 * HOUR)
      try {
        expect(await expireDue(tx, after, w.org.id)).toBe(1)
      } finally {
        released.mockRestore()
      }
      const status = async (id: string) =>
        (await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id)))[0]?.status
      expect(await status(first.requestId)).toBe('pending')
      expect(await status(later.waiting?.requestId ?? '')).toBe('expired')
      expect(await expireDue(tx, after, w.org.id)).toBe(1)
      expect((await jobOf(w, first.jobId))?.status).toBe('staged')
    }))
})

describe('why an import is staged again (lastRequest)', () => {
  const lastOf = async (w: World, jobId: string) =>
    (await w.client.projects.boqImport.list({ projectId: w.vg.id })).items.find(
      (j) => j.id === jobId,
    )?.lastRequest

  it('says who rejected it and why, until it is sent again', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId, requestId } = await ask(w)
      await w.owner.approvals.decide({ requestId, decision: 'reject', comment: 'Not this one' })
      const history = await w.client.projects.boqImport.list({ projectId: w.vg.id })
      expect(history.items[0]).toMatchObject({
        status: 'staged',
        itemCount: 0,
        requestedItems: 1,
        requestedTotal: '10000.00',
      })
      expect(await lastOf(w, jobId)).toEqual({
        requestId,
        status: 'rejected',
        by: { name: 'Olumide Bankole' },
        comment: 'Not this one',
        at: expect.any(String),
      })
      const again = await w.client.projects.boqImport.commit({ jobId, reason: 'Revised' })
      expect(again.job).toMatchObject({
        status: 'waiting',
        lastRequest: null,
        requestedItems: 1,
        requestedTotal: '10000.00',
      })
      expect(again.summary.pending).toMatchObject([{ kind: 'import', delta: '10000.00' }])
    }))

  it('says when its maker cancelled it, or it ran out', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const first = await ask(w)
      await w.client.approvals.cancel({ id: first.requestId })
      expect(await lastOf(w, first.jobId)).toMatchObject({
        status: 'cancelled',
        by: { name: 'Kunle Ojo' },
        comment: null,
      })
      const again = await w.client.projects.boqImport.commit({
        jobId: first.jobId,
        reason: 'Variation order 1, again',
      })
      await expireDue(tx, new Date(Date.now() + 8 * 24 * HOUR), w.org.id)
      expect(await lastOf(w, first.jobId)).toMatchObject({
        requestId: again.waiting?.requestId,
        status: 'expired',
        by: null,
      })
    }))

  it('keeps the last request only as the job is staged again (the 0039 guard)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId, requestId } = await ask(w)
      await w.owner.approvals.decide({ requestId, decision: 'reject', comment: 'Not this one' })
      // Staged, it can't be cleared (or pointed elsewhere) without being sent again.
      await expect(
        tx.transaction((sp) =>
          sp
            .update(importJobs)
            .set({ lastApprovalRequestId: null })
            .where(eq(importJobs.id, jobId)),
        ),
      ).rejects.toMatchObject({ cause: { constraint: 'import_jobs_flow' } })
      expect((await jobOf(w, jobId))?.lastApprovalRequestId).toBe(requestId)
    }))
})
