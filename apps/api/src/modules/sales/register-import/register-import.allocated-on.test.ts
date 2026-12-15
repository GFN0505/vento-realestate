import { and, asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, importJobs, unitAllocations, units } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import {
  AS_AT,
  dmy,
  type RegisterWorld,
  registerWorld,
  SOLD_ON,
  soldRow,
  stage,
  tableCounts,
  unitStatuses,
} from './register-import.test-world'

// "Allocated on" in the sales register (slice 6 plan §5, PR 4; owner's question 7): an allocation
// made before Vento Real Estate is recorded with source `import`, no letter and the unit
// `allocated`; the import's Undo removes it and puts each unit back as it was.

const ALLOCATED_ON = AS_AT

async function refused(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx.transaction(async (inner) => write(inner)).catch((e: unknown) => e)
}

/** B-01 (new), A-01 (available) and A-02 (not released) sold and allocated; B-02 sold only. */
async function importAllocated(w: RegisterWorld) {
  const a02 = w.existing.find((u) => u.number === 'A-02')
  if (!a02) throw new Error('A-02 is in the world')
  await w.tx.update(units).set({ status: 'not_released' }).where(eq(units.id, a02.id))
  const on = { allocatedOn: dmy(ALLOCATED_ON) }
  const c = w.client()
  const jobId = await stage(c, w.vg.id, [
    soldRow(1, on),
    soldRow(2),
    { ...soldRow(3, on), unitNumber: 'A-01', block: 'Block A' },
    { ...soldRow(4, on), unitNumber: 'A-02', block: 'Block A' },
  ])
  const counts = await c.sales.registerImport.check({ jobId })
  const out = await c.sales.registerImport.commit({ jobId })
  return { jobId, counts, out }
}

const allocationsOf = (tx: DbOrTx, jobId: string) =>
  tx
    .select({
      unit: units.number,
      source: unitAllocations.source,
      allocatedOn: unitAllocations.allocatedOn,
      letterDocumentId: unitAllocations.letterDocumentId,
      percentPaid: unitAllocations.percentPaid,
      endedAt: unitAllocations.endedAt,
    })
    .from(unitAllocations)
    .innerJoin(units, eq(units.id, unitAllocations.unitId))
    .where(eq(unitAllocations.importJobId, jobId))
    .orderBy(asc(units.number))

describe('Allocated on in a sales register import', () => {
  it('records import allocations with no letter and the units allocated', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId, counts, out } = await importAllocated(w)
      expect(counts).toMatchObject({ ready: 4, sales: 4, allocated: 3 })
      expect(out.summary).toMatchObject({ sales: 4, allocated: 3 })
      const row = { source: 'import', allocatedOn: ALLOCATED_ON, letterDocumentId: null }
      expect(await allocationsOf(tx, jobId)).toEqual(
        ['A-01', 'A-02', 'B-01'].map((unit) => ({
          unit,
          ...row,
          percentPaid: null,
          endedAt: null,
        })),
      )
      expect(await unitStatuses(tx, w.vg.id)).toMatchObject({
        'A-01': 'allocated',
        'A-02': 'allocated',
        'B-01': 'allocated',
        'B-02': 'subscribed',
      })
      // The deferred unit ⇔ allocation check holds at commit.
      await tx.execute(sql`set constraints all immediate`)
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.import.imported'),
          ),
        )
      expect(event?.metadata).toMatchObject({ jobId, sales: 4, allocated: 3 })
    }))

  it('refuses a date before the sale, so nothing is imported', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const before = await tableCounts(tx, w.org.id)
      const early = { allocatedOn: dmy(SOLD_ON.replace(/-\d\d$/, '-01')) }
      const jobId = await stage(c, w.vg.id, [soldRow(1, early)])
      expect(await c.sales.registerImport.check({ jobId })).toMatchObject({ needsFix: 1 })
      await expect(c.sales.registerImport.commit({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'rows_need_fixing' },
      })
      expect(await tableCounts(tx, w.org.id)).toEqual(before)
    }))

  it('keeps an import allocation from being deleted outside its Undo', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const { jobId } = await importAllocated(w)
      const e = await refused(tx, (i) =>
        i.delete(unitAllocations).where(eq(unitAllocations.importJobId, jobId)),
      )
      expect(isGuardViolation(e, 'unit_allocations_kept')).toBe(true)
    }))
})

describe('undoing an import with Allocated on', () => {
  it('removes its allocations exactly and puts each unit back as it was', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const before = await tableCounts(tx, w.org.id)
      const statuses = await unitStatuses(tx, w.vg.id)
      const { jobId } = await importAllocated(w)
      const out = await w.client().sales.registerImport.undo({ jobId })
      expect(out.job.status).toBe('undone')
      expect(await tableCounts(tx, w.org.id)).toEqual(before)
      expect(await unitStatuses(tx, w.vg.id)).toEqual({ ...statuses, 'A-02': 'not_released' })
      await tx.execute(sql`set constraints all immediate`)
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.import.undone'),
          ),
        )
      expect(event?.metadata).toMatchObject({ jobId, allocationsRemoved: 3, unitsReleased: 2 })
    }))

  it('reads an older import summary without the allocated count as none', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [soldRow(1)])
      await c.sales.registerImport.check({ jobId })
      await c.sales.registerImport.commit({ jobId })
      // A summary stored before slice 6, past the job's own write-once guard.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(
        sql`update ${importJobs} set summary = summary - 'allocated' where id = ${jobId}`,
      )
      await tx.execute(sql`set local session_replication_role = origin`)
      const list = await c.sales.registerImport.list({ projectId: w.vg.id })
      expect(list.items.find((j) => j.id === jobId)?.summary?.allocated).toBe(0)
    }))
})
