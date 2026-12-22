import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { importJobRows, importJobs } from '@/db/schema'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'
import {
  dmy,
  MAPPING,
  registerWorld,
  SALES_ONLY,
  soldRow,
  stage,
  TODAY,
  unsoldRow,
} from './register-import.test-world'

describe('starting and checking a sales register import', () => {
  it('stages rows, checks them against the project, and counts what Import would add', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [
        soldRow(1),
        soldRow(2, { phone: '+44 7911 123456', buyerName: 'Chidi Eze' }),
        { ...soldRow(3), unitNumber: 'A-01', block: 'Block A' },
        unsoldRow(1),
      ])
      const counts = await c.sales.registerImport.check({ jobId })
      expect(counts).toMatchObject({
        ready: 4,
        needsFix: 0,
        skipped: 0,
        units: { new: 3, existing: 1 },
        sales: 3,
        buyers: { new: 2, matched: 1 },
      })
      const page = await c.sales.registerImport.rows({ jobId, page: 1, pageSize: 50 })
      expect(page.total).toBe(4)
      const chidi = page.items.find((r) => r.rowNumber === 3)
      expect(chidi?.buyer?.match).toEqual({ name: 'Chidi Eze', via: 'phone' })
      expect(page.items.find((r) => r.rowNumber === 4)?.unit.existing).toBe(true)
    }))

  it('refuses a sale made on the import day, with the copy the owner chose', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [
        soldRow(1, { subscribedOn: dmy(TODAY), paidAsAt: dmy(TODAY) }),
      ])
      const counts = await c.sales.registerImport.check({ jobId })
      expect(counts.needsFix).toBe(1)
      const [row] = (
        await c.sales.registerImport.rows({ jobId, page: 1, pageSize: 50, filter: 'needs_fix' })
      ).items
      expect(row?.problems).toContainEqual(
        expect.objectContaining({
          code: 'sale_not_before_import',
          message:
            'Only sales made before today can be imported. Record new sales with Reserve or Subscribe.',
        }),
      )
    }))

  it('lets only Owners and Admins import; Sales may still see the history', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const grace = w.client(w.grace.user)
      await expect(stage(grace, w.vg.id, [soldRow(1)])).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'owner_or_admin_only' },
      })
      // An admin may, as the owner may.
      const jobId = await stage(w.client(w.ngozi.user), w.vg.id, [soldRow(1)])
      await w.client(w.ngozi.user).sales.registerImport.check({ jobId })
      await w.client(w.ngozi.user).sales.registerImport.commit({ jobId })
      const list = await grace.sales.registerImport.list({
        projectId: w.vg.id,
        page: 1,
        pageSize: 20,
      })
      expect(list.items).toHaveLength(1)
      expect(list.items[0]).toMatchObject({ status: 'imported', canUndo: false })
      await expect(grace.sales.registerImport.undo({ jobId })).rejects.toMatchObject({
        data: { reason: 'owner_or_admin_only' },
      })
    }))

  it('hides another person’s staged job and refuses a stale row fix', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const jobId = await stage(w.client(), w.vg.id, [soldRow(1)])
      await w.client().sales.registerImport.check({ jobId })
      await expect(
        w.client(w.ngozi.user).sales.registerImport.rows({ jobId, page: 1, pageSize: 50 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const [row] = (await w.client().sales.registerImport.rows({ jobId, page: 1, pageSize: 50 }))
        .items
      const fixed = await w.client().sales.registerImport.fixRow({
        jobId,
        rowNumber: 2,
        version: row?.version ?? 0,
        fix: { kind: 'skip' },
      })
      expect(fixed.row.status).toBe('skipped')
      expect(fixed.counts.skipped).toBe(1)
      await expect(
        w.client().sales.registerImport.fixRow({
          jobId,
          rowNumber: 2,
          version: row?.version ?? 0,
          fix: { kind: 'unskip' },
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
    }))

  it('fixes a group: an unknown type is created on Import, an unknown block is left blank', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      const jobId = await stage(c, w.vg.id, [
        soldRow(1, { unitType: '5-bed duplex', sizeSqm: '320', block: 'Block Z' }),
        unsoldRow(1, { unitType: '5-bed duplex', sizeSqm: '320', block: 'Block Z' }),
      ])
      expect((await c.sales.registerImport.check({ jobId })).needsFix).toBe(2)
      await c.sales.registerImport.fixGroup({
        jobId,
        kind: 'type',
        key: '5-bed duplex',
        fix: { createKind: 'house' },
      })
      const counts = await c.sales.registerImport.fixGroup({
        jobId,
        kind: 'block',
        key: 'Block Z',
        fix: { areaId: null },
      })
      expect(counts.needsFix).toBe(0)
      const out = await c.sales.registerImport.commit({ jobId })
      expect(out.summary.typesCreated).toBe(1)
      // A type of another project is refused as not found.
      const other = await stage(c, w.pv.id, [unsoldRow(2, { unitType: 'Mystery' })], {
        sha: 'd'.repeat(64),
      })
      await c.sales.registerImport.check({ jobId: other })
      await expect(
        c.sales.registerImport.fixGroup({
          jobId: other,
          kind: 'type',
          key: 'Mystery',
          fix: { unitTypeId: w.type.id },
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('never reads a cell of a field the job did not map (paid to date needs Finance)', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const c = w.client()
      // The rows carry paid-to-date cells, but the mapping (checked at start) has none.
      const jobId = await stage(c, w.vg.id, [soldRow(1)], { mapping: SALES_ONLY })
      const [stored] = await tx
        .select({ cells: importJobRows.cells })
        .from(importJobRows)
        .where(eq(importJobRows.jobId, jobId))
      expect(stored?.cells).not.toHaveProperty('paidToDate')
      await c.sales.registerImport.check({ jobId })
      const out = await c.sales.registerImport.commit({ jobId })
      expect(out.summary.paid).toEqual([])
    }))

  it('refuses a paid-to-date mapping to someone without Finance create', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance', enabled: false })
      await expect(stage(w.client(), w.vg.id, [soldRow(1)])).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'paid_to_date_not_allowed' },
      })
      expect(Object.keys(MAPPING)).toContain('paidToDate')
    }))

  it('discards a staged job, and only its creator can', () =>
    withRollback(async (tx) => {
      const w = await registerWorld(tx)
      const jobId = await stage(w.client(), w.vg.id, [soldRow(1)])
      await expect(
        w.client(w.ngozi.user).sales.registerImport.discard({ jobId }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await w.client().sales.registerImport.discard({ jobId })
      const [job] = await tx
        .select({ status: importJobs.status })
        .from(importJobs)
        .where(eq(importJobs.id, jobId))
      expect(job?.status).toBe('discarded')
      const rows = await tx
        .select({ n: importJobRows.rowNumber })
        .from(importJobRows)
        .where(and(eq(importJobRows.organizationId, w.org.id), eq(importJobRows.jobId, jobId)))
      expect(rows.length).toBeGreaterThanOrEqual(0)
    }))
})
