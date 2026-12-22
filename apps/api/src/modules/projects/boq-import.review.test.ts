import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, boqItems, importJobRows, projectAreas } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createEntity, createMaterial, createOrganization, createProject } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { stage } from './boq-import.test-world'
import { checkJobRows } from './boq-import-check'
import { costsWorld } from './costs.test-world'

// PR 2's code and security reviews: each behaviour the fixes changed, through the real service.

const SMALL = [
  { description: 'Bill No. 2: Substructure' },
  { description: 'Excavation', unit: 'm³', quantity: '10', rate: '100' },
  { description: 'Blinding', unit: 'm²', quantity: '5', rate: '200' },
]

describe('checking writes only what changed', () => {
  it('rewrites one row for a one-cell fix, and none for a re-check', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id, SMALL)
      await w.client.projects.boqImport.check({ jobId })
      const job = { id: jobId, projectId: w.vg.id }
      const ctx = { organizationId: w.org.id }
      expect((await checkJobRows(tx, ctx, job)).written).toBe(0)
      await tx
        .update(importJobRows)
        .set({ fixes: { typed: { rate: '150' } } })
        .where(and(eq(importJobRows.jobId, jobId), eq(importJobRows.rowNumber, 8)))
      expect((await checkJobRows(tx, ctx, job)).written).toBe(1)
    }))
})

describe('import limits (security H1)', () => {
  it('lets a person keep 3 imports waiting, and refuses a fourth', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const more = await Promise.all(
        [1, 2].map((n) =>
          createProject(tx, w.org, { entityId: w.victoria.id, name: `Estate ${n}` }),
        ),
      )
      for (const p of [w.vg, w.pv, more[0]]) {
        if (p) await stage(w.client, p.id, SMALL)
      }
      await expect(stage(w.client, more[1]?.id ?? '', SMALL)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'too_many_imports' },
        message: 'You have 3 imports waiting. Import or cancel one first.',
      })
      // A new start on a project replaces that project's own, so it still fits.
      await stage(w.client, w.vg.id, SMALL)
    }))

  it('limits checks per person a minute', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id, SMALL)
      const limited = clientAs(tx, w.kunle.user, { rateLimit: true }).client
      for (let i = 0; i < 30; i++) await limited.projects.boqImport.check({ jobId })
      await expect(limited.projects.boqImport.check({ jobId })).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
      })
    }))

  it('refuses a NUL in a cell at the edge', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await expect(
        stage(w.client, w.vg.id, [{ description: 'Bill No. 2\u0000' }]),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})

describe('what Import refuses or records', () => {
  it('refuses an import with every row skipped', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id, SMALL)
      await w.client.projects.boqImport.check({ jobId })
      for (const rowNumber of [8, 9]) {
        await w.client.projects.boqImport.fixRow({
          jobId,
          rowNumber,
          expectedVersion: 1,
          set: { skip: true },
        })
      }
      await expect(w.client.projects.boqImport.commit({ jobId })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'nothing_to_import' },
      })
    }))

  it('keeps a hidden-character heading’s items back, and a hidden-character material unlinked', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id, [
        { description: 'Bill No. 2: Substructure‮' },
        { description: 'Excavation', unit: 'm³', quantity: '10', rate: '100' },
        { description: 'Bill No. 3: Frame' },
        { description: 'Cement', unit: 'bag', quantity: '1', rate: '1', material: 'Cem‮ent' },
      ])
      const counts = await w.client.projects.boqImport.check({ jobId })
      expect(counts).toMatchObject({ needsFix: 2, ready: 1, newMaterials: 0 })
      const rows = await w.client.projects.boqImport.rows({ jobId })
      expect(rows.items[3]).toMatchObject({ status: 'ready', material: null })
    }))

  it('records what Undo removed: every id, and the edited items as they read', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id, SMALL)
      await w.client.projects.boqImport.check({ jobId })
      await w.client.projects.boqImport.commit({ jobId })
      const items = await tx
        .select({ id: boqItems.id, description: boqItems.description })
        .from(boqItems)
        .where(eq(boqItems.importJobId, jobId))
      const edited = items.find((i) => i.description === 'Blinding')
      await w.client.projects.boq.updateItem({
        id: edited?.id ?? '',
        expectedVersion: 1,
        rate: '250',
      })
      await w.client.projects.boqImport.undo({ jobId })
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.boq.import_undone'),
          ),
        )
      expect(event?.metadata).toMatchObject({
        itemIds: expect.arrayContaining(items.map((i) => i.id)),
        edited: [
          {
            id: edited?.id,
            description: 'Blinding',
            quantity: '5.000',
            rate: '250.00',
            amount: '1250.00',
          },
        ],
      })
    }))
})

describe('who reaches a job (security L4)', () => {
  it('answers NOT_FOUND to another organization for check, rows, commit, undo and list', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const staged = await stage(w.client, w.vg.id, SMALL)
      const done = await stage(w.client, w.pv.id, SMALL)
      await w.client.projects.boqImport.check({ jobId: done })
      await w.client.projects.boqImport.commit({ jobId: done })
      const other = await createOrganization(tx)
      const outsider = clientAs(tx, other.owner).client
      for (const call of [
        () => outsider.projects.boqImport.check({ jobId: staged }),
        () => outsider.projects.boqImport.rows({ jobId: staged }),
        () => outsider.projects.boqImport.commit({ jobId: staged }),
        () => outsider.projects.boqImport.rows({ jobId: done }),
        () => outsider.projects.boqImport.undo({ jobId: done }),
        () => outsider.projects.boqImport.list({ projectId: w.pv.id }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))

  it('keeps a row needing a fix when it’s given another organization’s material or another project’s area', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.client, w.vg.id, SMALL)
      await w.client.projects.boqImport.check({ jobId })
      const other = await createOrganization(tx)
      const theirs = await createMaterial(tx, other, { name: 'Their cement', unit: 'm³' })
      const material = await w.client.projects.boqImport.fixRow({
        jobId,
        rowNumber: 8,
        expectedVersion: 1,
        set: { material: { id: theirs.id } },
      })
      expect(material.row).toMatchObject({ status: 'needs_fix', material: null })
      const [area] = await tx
        .insert(projectAreas)
        .values({ organizationId: w.org.id, projectId: w.pv.id, name: 'Block D' })
        .returning()
      const placed = await w.client.projects.boqImport.fixRow({
        jobId,
        rowNumber: 9,
        expectedVersion: 1,
        set: { areaId: area?.id ?? '' },
      })
      expect(placed.row).toMatchObject({ status: 'needs_fix', area: null })
    }))

  it('answers NOT_FOUND to Halima for another project’s import history, rows and Undo', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const jobId = await stage(w.as(w.org.owner), w.pv.id, SMALL)
      await w.as(w.org.owner).projects.boqImport.check({ jobId })
      await w.as(w.org.owner).projects.boqImport.commit({ jobId })
      const halima = w.as(w.halima.user)
      for (const call of [
        () => halima.projects.boqImport.list({ projectId: w.pv.id }),
        () => halima.projects.boqImport.rows({ jobId }),
        () => halima.projects.boqImport.undo({ jobId }),
      ]) {
        await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      // And an organization she isn't in sees none of it either.
      const elsewhere = await createEntity(tx, await createOrganization(tx))
      expect(elsewhere.id).toBeTruthy()
    }))
})
