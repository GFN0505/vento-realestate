import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, units } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createUnits, createUnitType } from '@/test/factories'
import { salesWorld } from './sales.test-world'

// Changing units (plan §11 "Units"): edit, release and hold back, archive and restore.

async function world(tx: Parameters<typeof salesWorld>[0]) {
  const w = await salesWorld(tx)
  const type = await createUnitType(tx, w.org, w.vg)
  const { units: list } = await createUnits(tx, w.org, w.vg, {
    type,
    numbers: ['A-13', 'A-14', 'A-15'],
    areaId: w.blocks.a.id,
  })
  const [a13, a14, a15] = list
  if (!a13 || !a14 || !a15) throw new Error('units missing')
  return { ...w, type, a13, a14, a15, client: w.as(w.grace.user) }
}

describe('sales.units.update', () => {
  it('changes number, block, type and size of an unsold unit, audited per field', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const big = await createUnitType(tx, w.org, w.vg, { name: '4-bed terrace', sizeSqm: '220' })
      const out = await w.client.sales.units.update({
        id: w.a14.id,
        expectedVersion: 1,
        number: 'a-14x',
        blockName: 'block b',
        typeId: big.id,
        sizeSqm: '225',
        notes: 'Corner piece',
      })
      expect(out).toMatchObject({
        number: 'A-14X',
        area: { id: w.blocks.b.id, name: 'Block B' },
        type: { id: big.id, name: '4-bed terrace' },
        sizeSqm: '225.00',
        notes: 'Corner piece',
        version: 2,
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.unit.updated'),
          ),
        )
      expect(event).toMatchObject({
        targetType: 'unit',
        targetLabel: 'A-14X · Victoria Gardens Phase 2',
        before: {
          number: 'A-14',
          block: 'Block A',
          type: '3-bed terrace',
          sizeSqm: '180.00',
          notes: null,
        },
        after: {
          number: 'A-14X',
          block: 'Block B',
          type: '4-bed terrace',
          sizeSqm: '225.00',
          notes: 'Corner piece',
        },
      })
    }))

  it('refuses a stale version, naming who changed it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w
        .as(w.olumide.user)
        .sales.units.update({ id: w.a14.id, expectedVersion: 1, notes: 'x' })
      await expect(
        w.client.sales.units.update({ id: w.a14.id, expectedVersion: 1, notes: 'y' }),
      ).rejects.toMatchObject({
        message: 'Olumide Bankole changed A-14 a moment ago. Check the latest, then save again.',
        data: { reason: 'stale', changedByName: 'Olumide Bankole' },
      })
    }))

  it('refuses a number another unit has, archived ones included, any case', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createUnits(tx, w.org, w.vg, { type: w.type, numbers: ['A-99'], archived: true })
      await expect(
        w.client.sales.units.update({ id: w.a14.id, expectedVersion: 1, number: 'a-13' }),
      ).rejects.toMatchObject({ data: { reason: 'number_taken' } })
      await expect(
        w.client.sales.units.update({ id: w.a14.id, expectedVersion: 1, number: 'A-99' }),
      ).rejects.toMatchObject({ message: 'A-99 is already a unit in this project.' })
    }))

  it('changes only the notes of a sold unit', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const {
        units: [sold],
      } = await createUnits(tx, w.org, w.vg, {
        type: w.type,
        numbers: ['B-01'],
        status: 'subscribed',
      })
      const id = sold?.id ?? ''
      await expect(
        w.client.sales.units.update({ id, expectedVersion: 1, number: 'B-02' }),
      ).rejects.toMatchObject({ data: { reason: 'has_sale' } })
      const noted = await w.client.sales.units.update({
        id,
        expectedVersion: 1,
        notes: 'Buyer abroad',
      })
      expect(noted).toMatchObject({ notes: 'Buyer abroad', status: 'subscribed' })
    }))
})

describe('sales.units.setReleased', () => {
  it('holds back and releases again (Undo), leaving units already there unchanged', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const ids = [w.a13.id, w.a14.id]
      const held = await w.client.sales.units.setReleased({ ids, released: false })
      expect(held).toEqual({ changed: [w.a13.id, w.a14.id].sort(), unchanged: [], refused: [] })
      const again = await w.client.sales.units.setReleased({
        ids: [w.a13.id, w.a15.id],
        released: false,
      })
      expect(again).toMatchObject({ changed: [w.a15.id], unchanged: [w.a13.id] })
      const undo = await w.client.sales.units.setReleased({ ids: held.changed, released: true })
      expect(undo.changed.sort()).toEqual(held.changed)
      const [a14] = await tx.select().from(units).where(eq(units.id, w.a14.id))
      expect(a14).toMatchObject({ status: 'available', version: 3 })
      const actions = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(eq(auditEvents.targetId, w.a14.id))
      expect(actions.map((a) => a.action).sort()).toEqual([
        'sales.unit.held_back',
        'sales.unit.released',
      ])
    }))

  it('refuses holding back a reserved or sold unit, with the reason, changing the rest', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const {
        units: [reserved],
      } = await createUnits(tx, w.org, w.vg, {
        type: w.type,
        numbers: ['A-16'],
        status: 'reserved',
      })
      const out = await w.client.sales.units.setReleased({
        ids: [w.a13.id, reserved?.id ?? ''],
        released: false,
      })
      expect(out.changed).toEqual([w.a13.id])
      expect(out.refused).toEqual([
        {
          id: reserved?.id,
          number: 'A-16',
          reason: 'A-16 has a sale. Only available units can be held back.',
        },
      ])
    }))

  it('refuses units of two projects at once, changing nothing', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const {
        units: [b1],
      } = await createUnits(tx, w.org, w.pv, { numbers: ['B-01'] })
      await expect(
        w.client.sales.units.setReleased({ ids: [w.a13.id, b1?.id ?? ''], released: false }),
      ).rejects.toMatchObject({ data: { reason: 'mixed_projects' } })
      const [a13] = await tx.select().from(units).where(eq(units.id, w.a13.id))
      expect(a13?.status).toBe('available')
    }))
})

describe('sales.units.archive and restore', () => {
  it('archives and restores idempotently (Undo-safe)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const owner = w.as(w.olumide.user)
      const archived = await owner.sales.units.archive({ id: w.a14.id })
      expect(archived.archivedAt).not.toBeNull()
      expect((await owner.sales.units.archive({ id: w.a14.id })).archivedAt).toBe(
        archived.archivedAt,
      )
      const restored = await owner.sales.units.restore({ id: w.a14.id })
      expect(restored.archivedAt).toBeNull()
      expect((await owner.sales.units.restore({ id: w.a14.id })).archivedAt).toBeNull()
      const [row] = await tx.select().from(units).where(eq(units.id, w.a14.id))
      expect(row?.version).toBe(3)
    }))

  it('refuses archiving a unit with a sale', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const {
        units: [sold],
      } = await createUnits(tx, w.org, w.vg, {
        type: w.type,
        numbers: ['A-20'],
        status: 'subscribed',
      })
      await expect(
        w.as(w.olumide.user).sales.units.archive({ id: sold?.id ?? '' }),
      ).rejects.toMatchObject({
        message: 'A-20 has a sale. Only available or unreleased units can be archived.',
        data: { reason: 'has_sale' },
      })
    }))

  it('keeps archived units out of the grid and in the list’s Archived chip', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.as(w.olumide.user).sales.units.archive({ id: w.a14.id })
      const grid = await w.client.sales.units.grid({ projectId: w.vg.id })
      expect(grid.items.map((u) => u.number)).toEqual(['A-13', 'A-15'])
      const archived = await w.client.sales.units.list({ status: 'archived' })
      expect(archived.items.map((u) => u.number)).toEqual(['A-14'])
    }))
})

describe('sales.units.activity', () => {
  it('reads the unit’s trail newest first, without the unit’s name', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.client.sales.units.setReleased({ ids: [w.a14.id], released: false })
      await w.client.sales.units.update({ id: w.a14.id, expectedVersion: 2, notes: 'Corner piece' })
      const page = await w.client.sales.units.activity({ id: w.a14.id })
      expect(page.items.map((e) => e.what)).toEqual(['Changed a unit', 'Held back a unit'])
      expect(page.items[0]?.changes).toEqual([
        { label: 'Notes', before: null, after: 'Corner piece' },
      ])
      expect(page.items[0]?.actor).toMatchObject({ name: 'Grace Umeh' })
    }))
})
