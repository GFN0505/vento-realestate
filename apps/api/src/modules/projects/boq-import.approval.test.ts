import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { expireDue } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { auditEvents, importJobs } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { discardUnused } from '@/modules/imports/import-jobs'
import { withRollback } from '@/test/db'
import {
  createBoqItem,
  createEntity,
  createOrganization,
  createProject,
  keepOriginalBudgetOf,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { stage } from './boq-import.test-world'
import { costsWorld } from './costs.test-world'

// Imports and their Undo on a baselined project wait as one `projects.boq.change` request with
// what they move (decision 0038). A waiting job is frozen and the 24-hour sweep leaves it alone;
// a rejected, expired or cancelled request stages it again with 24 fresh hours. Every sweep and
// expiry clock is an argument, so nothing depends on the time of day in Lagos.

const HOUR = 3_600_000
const FILE = [
  { description: 'Bill No. 3: Frame' },
  { description: 'Extra columns', unit: 'nr', quantity: '10', rate: '1,000' },
]

async function world(tx: DbOrTx, options: { baselined?: boolean } = {}) {
  const w = await costsWorld(tx)
  await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
  await createBoqItem(tx, w.org, w.vg, { quantity: '18400', rate: '8600' })
  if (options.baselined !== false) await keepOriginalBudgetOf(tx, w.org, w.vg)
  const owner = w.as(w.org.owner)
  const decide = (requestId: string, decision: 'approve' | 'reject') =>
    owner.approvals.decide({ requestId, decision, comment: 'Not this variation' })
  return { ...w, owner, decide }
}

type World = Awaited<ReturnType<typeof world>>

async function ask(w: World) {
  const jobId = await stage(w.client, w.vg.id, FILE, { fileName: 'Variation 1.xlsx' })
  await w.client.projects.boqImport.check({ jobId })
  const sent = await w.client.projects.boqImport.commit({ jobId, reason: 'Variation order 1' })
  return { jobId, sent, requestId: sent.waiting?.requestId ?? '' }
}

async function jobOf(w: World, id: string) {
  const [row] = await w.tx.select().from(importJobs).where(eq(importJobs.id, id))
  return row
}

describe('projects.boq.change: imports', () => {
  it('waits as one request for the import’s total, adding nothing yet', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId, sent, requestId } = await ask(w)
      expect(sent.waiting?.waitingOn).toBe('Olumide Bankole')
      expect(sent.job).toMatchObject({ status: 'waiting', approvalRequestId: requestId })
      expect(sent.summary.total).toBe('158240000.00')
      expect(sent.summary.pending).toMatchObject([
        { kind: 'import', jobId, description: 'Variation 1.xlsx', amount: '10000.00' },
      ])
      expect((await w.client.projects.boqImport.waiting({})).items).toMatchObject([
        { id: jobId, status: 'waiting' },
      ])
    }))

  it('freezes the waiting job, and the 24-hour sweep leaves it alone', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId } = await ask(w)
      const waiting = { code: 'CONFLICT', data: { reason: 'job_waiting' } }
      await expect(
        w.client.projects.boqImport.commit({ jobId, reason: 'Again' }),
      ).rejects.toMatchObject(waiting)
      await expect(
        w.client.projects.boqImport.fixRow({
          jobId,
          rowNumber: 8,
          expectedVersion: 1,
          set: { skip: true },
        }),
      ).rejects.toMatchObject(waiting)
      await expect(w.client.projects.boqImport.discard({ jobId })).rejects.toMatchObject(waiting)
      const later = new Date((await jobOf(w, jobId))?.updatedAt.getTime() ?? 0)
      await discardUnused(tx, new Date(later.getTime() + 72 * HOUR), w.org.id)
      expect((await jobOf(w, jobId))?.status).toBe('waiting')
    }))

  it('imports once approved, with who approved in the audit', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId, requestId } = await ask(w)
      await w.decide(requestId, 'approve')
      expect(await jobOf(w, jobId)).toMatchObject({
        status: 'imported',
        approvalRequestId: requestId,
      })
      const boq = await w.client.projects.boq.list({ projectId: w.vg.id })
      expect(boq.summary.total).toBe('158250000.00')
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.boq.imported'),
          ),
        )
      expect(event?.metadata).toMatchObject({ jobId, approvedBy: [{ name: 'Olumide Bankole' }] })
    }))

  it('stages it again on rejection, with 24 fresh hours from the decision', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const { jobId, requestId } = await ask(w)
      await w.decide(requestId, 'reject')
      const job = await jobOf(w, jobId)
      expect(job).toMatchObject({ status: 'staged', approvalRequestId: null })
      const decided = job?.updatedAt.getTime() ?? 0
      await discardUnused(tx, new Date(decided + 24 * HOUR), w.org.id)
      expect((await jobOf(w, jobId))?.status).toBe('staged')
      await discardUnused(tx, new Date(decided + 24 * HOUR + 1), w.org.id)
      expect((await jobOf(w, jobId))?.status).toBe('discarded')
    }))

  it('stages it again when the request expires or Kunle cancels it, ready to send again', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const first = await ask(w)
      await expireDue(tx, new Date(Date.now() + 8 * 24 * HOUR), w.org.id)
      expect((await jobOf(w, first.jobId))?.status).toBe('staged')
      const again = await w.client.projects.boqImport.commit({
        jobId: first.jobId,
        reason: 'Variation order 1, again',
      })
      expect(again.job.status).toBe('waiting')
      await w.client.approvals.cancel({ id: again.waiting?.requestId ?? '' })
      expect((await jobOf(w, first.jobId))?.status).toBe('staged')
    }))

  it('undoes an import only once approved, and only one Undo at a time', () =>
    withRollback(async (tx) => {
      const w = await world(tx, { baselined: false })
      const { jobId } = await ask(w)
      await keepOriginalBudgetOf(tx, w.org, w.vg)
      const sent = await w.client.projects.boqImport.undo({ jobId, reason: 'Wrong variation' })
      expect(sent.job.status).toBe('imported')
      expect(sent.summary.pending).toMatchObject([{ kind: 'undo', jobId, amount: '10000.00' }])
      await expect(
        w.client.projects.boqImport.undo({ jobId, reason: 'Wrong variation' }),
      ).rejects.toMatchObject({ data: { reason: 'waiting_for_approval' } })
      await w.decide(sent.waiting?.requestId ?? '', 'approve')
      expect((await jobOf(w, jobId))?.status).toBe('undone')
    }))
})

describe('projects.boq.change: nobody else to approve', () => {
  it('lets the only owner change the budget at once, marked in the audit', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx, { name: 'Sole Owner Homes Ltd' })
      await seedDefaultRules(tx, org.id, org.ownerMemberId)
      const entity = await createEntity(tx, org, { name: 'Sole Owner SPV Ltd' })
      const project = await createProject(tx, org, {
        entityId: entity.id,
        status: 'in_construction',
      })
      const item = await createBoqItem(tx, org, project)
      await keepOriginalBudgetOf(tx, org, project)
      const { client } = clientAs(tx, org.owner)
      const saved = await client.projects.boq.updateItem({
        id: item.id,
        expectedVersion: 1,
        quantity: '120',
      })
      expect(saved).toMatchObject({ waiting: null, item: { quantity: '120.000' } })
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.action, 'projects.boq.item_changed'),
          ),
        )
      expect(event?.metadata).toMatchObject({ change: 'edited', noApprover: true })
    }))
})
