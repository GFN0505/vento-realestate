import { and, asc, eq, isNull } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, projectAreas, projects, units, unitTypes } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createPriceList, createUnits, createUnitType } from '@/test/factories'
import { salesWorld } from './sales.test-world'

// Bulk create: padding, per-call limits, blocks matched by name, money in the preview, and who may
// add units where (plan §11 "Bulk create").

const ROW = { from: 'A-01', to: 'A-03' }

describe('sales.units.bulkCreate: numbers and limits', () => {
  it('creates exactly 500 units in one run, keeping the three-digit padding', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const out = await w.as(w.grace.user).sales.units.bulkCreate({
        projectId: w.vg.id,
        rows: [{ from: 'P-001', to: 'P-500', typeId: type.id }],
      })
      expect(out).toEqual({ created: 500, skipped: [], projectUnits: 500 })
      const [first, last] = [
        await tx
          .select()
          .from(units)
          .where(and(eq(units.projectId, w.vg.id), eq(units.number, 'P-001'))),
        await tx
          .select()
          .from(units)
          .where(and(eq(units.projectId, w.vg.id), eq(units.number, 'P-500'))),
      ]
      expect([first.length, last.length]).toEqual([1, 1])
    }))

  it('keeps From’s width: A-8 to A-11 is unpadded, A-08 to A-11 is padded', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const client = w.as(w.grace.user)
      await client.sales.units.bulkCreate({
        projectId: w.vg.id,
        rows: [
          { from: 'A-8', to: 'A-11', typeId: type.id },
          { from: 'B-08', to: 'B-11', typeId: type.id },
        ],
      })
      const rows = await tx
        .select({ n: units.number })
        .from(units)
        .where(eq(units.projectId, w.vg.id))
        .orderBy(asc(units.number))
      expect(rows.map((r) => r.n)).toEqual([
        'A-10',
        'A-11',
        'A-8',
        'A-9',
        'B-08',
        'B-09',
        'B-10',
        'B-11',
      ])
    }))

  it('refuses a number in two rows when the ranges overlap, or differ only by case or spaces', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const client = w.as(w.grace.user)
      const clash = (rows: { from: string; to?: string }[]) =>
        client.sales.units.bulkCreate({
          projectId: w.vg.id,
          rows: rows.map((r) => ({ ...r, typeId: type.id })),
        })
      await expect(clash([ROW, { from: 'A-03', to: 'A-05' }])).rejects.toMatchObject({
        data: { reason: 'duplicate_in_run' },
      })
      await expect(clash([ROW, { from: ' a-02 ' }])).rejects.toMatchObject({
        data: { reason: 'duplicate_in_run' },
      })
      expect(await tx.select().from(units).where(eq(units.projectId, w.vg.id))).toEqual([])
    }))

  it('treats A-1 and A-01 as two different numbers', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const out = await w.as(w.grace.user).sales.units.bulkCreate({
        projectId: w.vg.id,
        rows: [
          { from: 'A-1', typeId: type.id },
          { from: 'A-01', typeId: type.id },
        ],
      })
      expect(out.created).toBe(2)
    }))

  it('refuses 21 rows and 11 new types before touching anything', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const client = w.as(w.grace.user)
      const rows = Array.from({ length: 21 }, (_, i) => ({
        from: `R${i + 1}-01`,
        typeId: type.id,
      }))
      await expect(
        client.sales.units.bulkCreate({ projectId: w.vg.id, rows }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      const newTypes = Array.from({ length: 11 }, (_, i) => ({
        key: `k${i}`,
        name: `Type ${i}`,
        kind: 'plot' as const,
        sizeSqm: '500',
      }))
      await expect(
        client.sales.units.bulkCreate({
          projectId: w.vg.id,
          rows: [{ from: 'A-01', newTypeKey: 'k0' }],
          newTypes,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      expect(await tx.select().from(units).where(eq(units.projectId, w.vg.id))).toEqual([])
    }))

  it('refuses a number past 12 characters and a row with both a type and a new type', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const client = w.as(w.grace.user)
      await expect(
        client.sales.units.bulkCreate({
          projectId: w.vg.id,
          rows: [{ from: 'PLOT-A-0000001', typeId: type.id }],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(
        client.sales.units.bulkCreate({
          projectId: w.vg.id,
          rows: [{ from: 'A-01', typeId: type.id, newTypeKey: 'x' }],
          newTypes: [{ key: 'x', name: 'Other', kind: 'plot', sizeSqm: '500' }],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})

describe('sales.units.bulkCreate: blocks, types and sizes', () => {
  it('reuses a block by name in any case, without a project change', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const [before] = await tx.select().from(projects).where(eq(projects.id, w.vg.id))
      await w.as(w.grace.user).sales.units.bulkCreate({
        projectId: w.vg.id,
        rows: [{ blockName: ' block a ', ...ROW, typeId: type.id }],
      })
      const [after] = await tx.select().from(projects).where(eq(projects.id, w.vg.id))
      const live = await tx
        .select()
        .from(projectAreas)
        .where(and(eq(projectAreas.projectId, w.vg.id), isNull(projectAreas.archivedAt)))
      expect(live).toHaveLength(3)
      expect(after?.version).toBe(before?.version)
      const placed = await tx.select().from(units).where(eq(units.areaId, w.blocks.a.id))
      expect(placed).toHaveLength(3)
    }))

  it('adds a new block once when two rows spell it in different cases', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      await w.as(w.grace.user).sales.units.bulkCreate({
        projectId: w.vg.id,
        rows: [
          { blockName: 'Block D', from: 'D-01', to: 'D-02', typeId: type.id },
          { blockName: 'BLOCK d', from: 'D-03', typeId: type.id },
        ],
      })
      const named = await tx
        .select()
        .from(projectAreas)
        .where(and(eq(projectAreas.projectId, w.vg.id), eq(projectAreas.name, 'Block D')))
      expect(named).toHaveLength(1)
      const inD = await tx
        .select()
        .from(units)
        .where(eq(units.areaId, named[0]?.id ?? ''))
      expect(inD).toHaveLength(3)
    }))

  it('changes nothing and writes no audit event when every number already exists', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      await createUnits(tx, w.org, w.vg, { type, numbers: ['A-01', 'A-02', 'A-03'] })
      const [before] = await tx.select().from(projects).where(eq(projects.id, w.vg.id))
      const out = await w.as(w.grace.user).sales.units.bulkCreate({
        projectId: w.vg.id,
        rows: [{ blockName: 'Block Z', ...ROW, typeId: type.id }],
      })
      expect(out).toEqual({ created: 0, skipped: ['A-01', 'A-02', 'A-03'], projectUnits: 3 })
      const [after] = await tx.select().from(projects).where(eq(projects.id, w.vg.id))
      expect(after?.version).toBe(before?.version)
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.units.created'),
          ),
        )
      expect(events).toEqual([])
    }))

  it('adds no new type when every number of the run was skipped', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      await createUnits(tx, w.org, w.vg, { type, numbers: ['A-01'] })
      await w.as(w.grace.user).sales.units.bulkCreate({
        projectId: w.vg.id,
        rows: [{ from: 'A-01', newTypeKey: 'x' }],
        newTypes: [{ key: 'x', name: 'Penthouse', kind: 'flat', sizeSqm: '300' }],
      })
      const types = await tx.select().from(unitTypes).where(eq(unitTypes.projectId, w.vg.id))
      expect(types.map((t) => t.name)).toEqual(['3-bed terrace'])
    }))

  it('gives a row its own size, else its type’s, with 2 decimals', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      await w.as(w.grace.user).sales.units.bulkCreate({
        projectId: w.vg.id,
        rows: [
          { from: 'A-01', typeId: type.id, sizeSqm: '142.5' },
          { from: 'A-02', typeId: type.id },
        ],
      })
      const rows = await tx
        .select({ n: units.number, s: units.sizeSqm })
        .from(units)
        .where(eq(units.projectId, w.vg.id))
        .orderBy(asc(units.number))
      expect(rows).toEqual([
        { n: 'A-01', s: '142.50' },
        { n: 'A-02', s: '180.00' },
      ])
    }))

  it('refuses a type of another project of the same company as not found, writing nothing', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const foreign = await createUnitType(tx, w.org, w.pv)
      await expect(
        w.as(w.grace.user).sales.units.bulkCreate({
          projectId: w.vg.id,
          rows: [{ from: 'A-01', typeId: foreign.id }],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await tx.select().from(units).where(eq(units.projectId, w.vg.id))).toEqual([])
    }))
})

describe('sales.units.preview: money and sizes', () => {
  it('totals the new units’ size and list value to the kobo, leaving existing ones out', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg, { sizeSqm: '142.50' })
      await createUnits(tx, w.org, w.vg, { type, numbers: ['A-02'] })
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        prices: [{ typeId: type.id, price: '85000000.50' }],
      })
      const out = await w.as(w.grace.user).sales.units.preview({
        projectId: w.vg.id,
        rows: [{ ...ROW, typeId: type.id }],
      })
      expect(out).toMatchObject({
        newCount: 2,
        existsCount: 1,
        totalSqm: '285.00',
        totalValue: '170000001.00',
      })
    }))

  it('values units of a type with no price at nothing, not NaN', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const out = await w.as(w.grace.user).sales.units.preview({
        projectId: w.vg.id,
        rows: [{ ...ROW, typeId: type.id }],
      })
      expect(out.totalValue).toBe('0.00')
      expect(out.items.map((i) => i.listPrice)).toEqual([null, null, null])
    }))
})

describe('sales.units.bulkCreate: who may add units where', () => {
  it('refuses Funmi (limited to Parkview) on Victoria Gardens, preview and create, writing nothing', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const run = { projectId: w.vg.id, rows: [{ ...ROW, typeId: type.id }] }
      const client = w.as(w.funmi.user)
      await expect(client.sales.units.preview(run)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(client.sales.units.bulkCreate(run)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await tx.select().from(units).where(eq(units.projectId, w.vg.id))).toEqual([])
    }))

  it('lets Funmi add units on Parkview', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.pv)
      const out = await w.as(w.funmi.user).sales.units.bulkCreate({
        projectId: w.pv.id,
        rows: [{ ...ROW, typeId: type.id }],
      })
      expect(out.created).toBe(3)
    }))

  it('refuses a viewer', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      await expect(
        w.as(w.viewer.user).sales.units.bulkCreate({
          projectId: w.vg.id,
          rows: [{ ...ROW, typeId: type.id }],
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }))
})
