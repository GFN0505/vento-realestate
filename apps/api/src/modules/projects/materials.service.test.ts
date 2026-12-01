import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createBoqItem, createMaterial, createRate } from '@/test/factories'
import { costsWorld } from './costs.test-world'

describe('materials', () => {
  it('adds a material and audits it on the material, not a project', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const m = await w.client.projects.materials.create({
        name: 'Y12 rebar',
        unit: 'tonne',
        group: 'steel',
      })
      expect(m).toMatchObject({
        name: 'Y12 rebar',
        unit: 'tonne',
        group: 'steel',
        latest: null,
        boqRate: null,
        history: [],
        version: 1,
        effect: [],
        can: { edit: true, archive: true },
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.targetId, m.id)))
      expect(event).toMatchObject({
        action: 'projects.material.created',
        targetType: 'material',
        after: { name: 'Y12 rebar', unit: 'tonne', group: 'Steel' },
      })
    }))

  it('refuses a name already taken, in any case', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await expect(
        w.client.projects.materials.create({ name: 'cement 42.5r', unit: 'bag', group: 'other' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'name_taken' },
        message: "There's already a material called cement 42.5r. Open it instead.",
      })
    }))

  it('keeps the unit once a rate or a BoQ item points at it', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await expect(
        w.client.projects.materials.update({ id: w.cement.id, expectedVersion: 1, unit: 'tonne' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'unit_in_use' },
        message: 'Cement 42.5R already has rates or BoQ items per bag, so its unit stays.',
      })
      const linked = await createMaterial(tx, w.org, { name: 'Sharp sand', unit: 'trip' })
      await createBoqItem(tx, w.org, w.vg, { materialId: linked.id, unit: 'trip' })
      await expect(
        w.client.projects.materials.update({ id: linked.id, expectedVersion: 1, unit: 'tonne' }),
      ).rejects.toMatchObject({ data: { reason: 'unit_in_use' } })
      // Case only, or a name: fine.
      const renamed = await w.client.projects.materials.update({
        id: linked.id,
        expectedVersion: 1,
        name: 'Sharp sand (30 t)',
        unit: 'Trip',
      })
      expect(renamed).toMatchObject({ name: 'Sharp sand (30 t)', unit: 'Trip', version: 2 })
    }))

  it('names who saved a material since it was loaded', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const fresh = await w.client.projects.materials.create({
        name: 'Diesel',
        unit: 'litre',
        group: 'fuel',
      })
      await w.as(w.org.owner).projects.materials.update({
        id: fresh.id,
        expectedVersion: 1,
        group: 'other',
      })
      await expect(
        w.client.projects.materials.update({ id: fresh.id, expectedVersion: 1, name: 'AGO' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale', changedByName: 'Olumide Bankole' },
      })
    }))

  it('archives and restores (Undo), twice each answering as it is', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const archived = await w.client.projects.materials.archive({ id: w.cement.id })
      expect(archived.archivedAt).not.toBeNull()
      expect((await w.client.projects.materials.archive({ id: w.cement.id })).archivedAt).toBe(
        archived.archivedAt,
      )
      expect((await w.client.projects.materials.list({})).items).toEqual([])
      expect((await w.client.projects.materials.list({ archived: true })).total).toBe(1)
      expect((await w.client.projects.materials.options({})).items).toEqual([])
      const restored = await w.client.projects.materials.restore({ id: w.cement.id })
      expect(restored.archivedAt).toBeNull()
      expect((await w.client.projects.materials.restore({ id: w.cement.id })).version).toBe(
        restored.version,
      )
    }))

  it('refuses to restore a material whose name is taken meanwhile', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await w.client.projects.materials.archive({ id: w.cement.id })
      await w.client.projects.materials.create({
        name: 'Cement 42.5R',
        unit: 'bag',
        group: 'other',
      })
      await expect(w.client.projects.materials.restore({ id: w.cement.id })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'name_taken' },
      })
    }))

  it('lists by name with latest, BoQ rate, change and the 6-month line', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createRate(tx, w.org, w.cement, { rate: '9000.00', rateOn: '2026-01-02' })
      await createRate(tx, w.org, w.cement, { rate: '1.00', withdrawnReason: 'Typed wrong' })
      await createBoqItem(tx, w.org, w.vg, { materialId: w.cement.id, quantity: '100' })
      await createBoqItem(tx, w.org, w.pv, {
        materialId: w.cement.id,
        quantity: '300',
        rate: '8000',
      })
      const steel = await createMaterial(tx, w.org, {
        name: 'Y12 rebar',
        unit: 'tonne',
        group: 'steel',
      })
      const page = await w.client.projects.materials.list({})
      expect(page.items.map((m) => m.name)).toEqual(['Cement 42.5R', 'Y12 rebar'])
      const cement = page.items[0]
      // (100 × 8,600 + 300 × 8,000) ÷ 400 = 8,150; 9,800 is 20.2% above it.
      expect(cement).toMatchObject({
        latest: { rate: '9800.00', source: 'quote', supplierName: 'Okafor Cement Depot' },
        boqRate: '8150.00',
        vsBoqPercent: '20.2',
      })
      expect(cement?.history.at(-1)?.rate).toBe('9800.00')
      expect(cement?.history.some((h) => h.rate === '1.00')).toBe(false)
      expect(page.items[1]).toMatchObject({ id: steel.id, latest: null, boqRate: null })
      const steelOnly = await w.client.projects.materials.list({ group: 'steel' })
      expect(steelOnly.items.map((m) => m.name)).toEqual(['Y12 rebar'])
      expect((await w.client.projects.materials.list({ search: 'rebar' })).total).toBe(1)
    }))

  it('offers live materials in one unit for the item sheet', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createMaterial(tx, w.org, { name: 'Y12 rebar', unit: 'tonne' })
      const options = await w.client.projects.materials.options({ unit: 'BAG' })
      expect(options.items).toEqual([
        {
          id: w.cement.id,
          name: 'Cement 42.5R',
          unit: 'bag',
          group: 'cement_concrete',
          latest: { rate: '9800.00', rateOn: expect.any(String) },
        },
      ])
    }))

  it('answers NOT_FOUND for a material id that does not exist here', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await expect(
        w.client.projects.materials.get({ id: '0192f6a0-0000-7000-8000-000000000001' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})
