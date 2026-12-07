import { and, asc, eq, isNull } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, projectAreas, projects, units, unitTypes } from '@/db/schema'
import { withRollback } from '@/test/db'
import { archiveEntityRow, createPriceList, createUnits, createUnitType } from '@/test/factories'
import { addSixty, salesWorld, sixtyUnits } from './sales.test-world'

// Add units in bulk (plan §11 "Bulk create"): through the router as Grace (sales manager).

describe('sales.units.bulkCreate', () => {
  it('creates 60 units in one run as available, with their block, type and size', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const out = await w.as(w.grace.user).sales.units.bulkCreate(sixtyUnits(w))
      expect(out).toEqual({ created: 60, skipped: [], projectUnits: 60 })
      const rows = await tx
        .select({
          number: units.number,
          status: units.status,
          size: units.sizeSqm,
          area: units.areaId,
        })
        .from(units)
        .where(eq(units.projectId, w.vg.id))
        .orderBy(asc(units.number))
      expect(rows).toHaveLength(60)
      expect(rows[0]).toEqual({
        number: 'A-01',
        status: 'available',
        size: '180.00',
        area: w.blocks.a.id,
      })
      expect(rows.at(-1)).toMatchObject({ number: 'C-20', size: '220.00', area: w.blocks.c.id })
    }))

  it('audits the run once on the project, with the count and the range', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      await addSixty(w)
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.units.created'),
          ),
        )
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ targetType: 'project', targetId: w.vg.id })
      expect(events[0]?.metadata).toMatchObject({
        count: 60,
        first: 'A-01',
        last: 'C-20',
        blocks: ['Block A', 'Block B', 'Block C'],
        typeNames: ['3-bed terrace', '4-bed terrace'],
        projectId: w.vg.id,
        entityId: w.victoria.id,
      })
    }))

  it('previews new and existing numbers, any case, writing nothing', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      await createUnits(tx, w.org, w.vg, { type, numbers: ['a-05'] })
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        prices: [{ typeId: type.id, price: '85000000.00' }],
      })
      const preview = await w.as(w.grace.user).sales.units.preview({
        projectId: w.vg.id,
        rows: [{ blockName: 'Block D', from: 'A-01', to: 'A-06', typeId: type.id }],
      })
      expect(preview).toMatchObject({
        newCount: 5,
        existsCount: 1,
        totalSqm: '900.00',
        totalValue: '425000000.00',
        newBlocks: ['Block D'],
      })
      expect(preview.items[4]).toMatchObject({ number: 'A-05', result: 'exists' })
      expect(preview.items[0]).toMatchObject({ listPrice: '85000000.00', result: 'new' })
      expect(await tx.select().from(units).where(eq(units.projectId, w.vg.id))).toHaveLength(1)
    }))

  it('skips numbers that exist in any case, archived ones too, leaving them unchanged', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg, { name: 'Plot', kind: 'plot' })
      const {
        units: [kept],
      } = await createUnits(tx, w.org, w.vg, {
        type,
        numbers: ['a-02'],
        status: 'not_released',
      })
      await createUnits(tx, w.org, w.vg, { type, numbers: ['A-03'], archived: true })
      const out = await w.as(w.grace.user).sales.units.bulkCreate({
        projectId: w.vg.id,
        rows: [{ from: 'A-01', to: 'A-04', typeId: type.id }],
      })
      expect(out).toEqual({ created: 2, skipped: ['A-02', 'A-03'], projectUnits: 3 })
      const [same] = await tx
        .select()
        .from(units)
        .where(eq(units.id, kept?.id ?? ''))
      expect(same).toMatchObject({ number: 'a-02', status: 'not_released', version: 1 })
    }))

  it('adds new types and blocks in the same transaction, and a bad row rolls back all of it', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const client = w.as(w.grace.user)
      const run = sixtyUnits(w)
      await expect(
        client.sales.units.bulkCreate({
          ...run,
          rows: [...run.rows, { blockName: 'Block D', from: 'D-01', to: 'E-20', newTypeKey: 't3' }],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'range_invalid' } })
      expect(await tx.select().from(unitTypes).where(eq(unitTypes.projectId, w.vg.id))).toEqual([])
      expect(await tx.select().from(units).where(eq(units.projectId, w.vg.id))).toEqual([])
      const live = await tx
        .select({ name: projectAreas.name })
        .from(projectAreas)
        .where(and(eq(projectAreas.projectId, w.vg.id), isNull(projectAreas.archivedAt)))
      expect(live.map((a) => a.name)).toEqual(['Block A', 'Block B', 'Block C'])
    }))

  it('refuses 501 units, and a number in two rows', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const client = w.as(w.grace.user)
      await expect(
        client.sales.units.preview({
          projectId: w.vg.id,
          rows: [
            { from: 'A-001', to: 'A-300', typeId: type.id },
            { from: 'B-001', to: 'B-201', typeId: type.id },
          ],
        }),
      ).rejects.toMatchObject({
        message: 'Add up to 500 units at a time.',
        data: { reason: 'too_many_units' },
      })
      await expect(
        client.sales.units.bulkCreate({
          projectId: w.vg.id,
          rows: [
            { from: 'A-01', to: 'A-10', typeId: type.id },
            { from: 'a-05', typeId: type.id },
          ],
        }),
      ).rejects.toMatchObject({
        message: 'A-05 is in two rows.',
        data: { reason: 'duplicate_in_run' },
      })
    }))

  it('refuses a new type named like an existing one, any case', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      await createUnitType(tx, w.org, w.vg)
      await expect(
        w.as(w.grace.user).sales.units.preview({
          projectId: w.vg.id,
          rows: [{ from: 'A-01', newTypeKey: 'x' }],
          newTypes: [{ key: 'x', name: '3-BED TERRACE', kind: 'house', sizeSqm: '180' }],
        }),
      ).rejects.toMatchObject({ data: { reason: 'type_name_taken' } })
    }))

  it('counts a new block as a project change: an Edit project opened before is stale, naming Grace', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const [before] = await tx.select().from(projects).where(eq(projects.id, w.vg.id))
      const run = sixtyUnits(w)
      await w.as(w.grace.user).sales.units.bulkCreate({
        ...run,
        rows: [{ blockName: 'Block D', from: 'D-01', to: 'D-05', newTypeKey: 't3' }],
      })
      const [after] = await tx.select().from(projects).where(eq(projects.id, w.vg.id))
      expect(after?.version).toBe((before?.version ?? 0) + 1)
      await expect(
        w.as(w.kunle.user).projects.update({
          id: w.vg.id,
          expectedVersion: before?.version ?? 1,
          areas: [{ id: w.blocks.a.id, name: 'Block A' }],
        }),
      ).rejects.toMatchObject({
        data: { reason: 'stale', changedByName: 'Grace Umeh' },
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, w.vg.id),
            eq(auditEvents.action, 'projects.project.updated'),
          ),
        )
      expect(event?.after).toEqual({ areas: ['Block A', 'Block B', 'Block C', 'Block D'] })
      expect(event?.metadata).toMatchObject({ by: 'sales' })
    }))

  it('refuses an archived project or company, in the service and the database', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.pv)
      await tx
        .update(projects)
        .set({ archivedAt: new Date(), archivedByUserId: w.org.owner.id })
        .where(eq(projects.id, w.pv.id))
      const client = w.as(w.olumide.user)
      const run = { projectId: w.pv.id, rows: [{ from: 'B-01', typeId: type.id }] }
      await expect(client.sales.units.bulkCreate(run)).rejects.toMatchObject({
        data: { reason: 'project_archived' },
      })
      await archiveEntityRow(tx, w.victoria)
      await expect(client.sales.units.bulkCreate(sixtyUnits(w))).rejects.toMatchObject({
        data: { reason: 'entity_archived' },
      })
    }))
})
