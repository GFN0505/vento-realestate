import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, units, unitTypes } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createPriceList, createUnits, createUnitType } from '@/test/factories'
import { salesWorld } from './sales.test-world'

// Unit types (plan §2, question 9): up to 30 per project, unique names, editable, removable only
// while unused.

describe('sales.unitTypes', () => {
  it('adds a type, lists it with its unit count, and audits it on the project', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const client = w.as(w.grace.user)
      const type = await client.sales.unitTypes.create({
        projectId: w.vg.id,
        name: '3-bed terrace',
        kind: 'house',
        bedrooms: 3,
        sizeSqm: '180',
      })
      expect(type).toMatchObject({ name: '3-bed terrace', sizeSqm: '180.00', unitCount: 0 })
      await createUnits(tx, w.org, w.vg, { type: { id: type.id, sizeSqm: '180.00' }, count: 2 })
      const list = await client.sales.unitTypes.list({ projectId: w.vg.id })
      expect(list.items).toEqual([{ ...type, unitCount: 2 }])
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.unit_type.created'),
          ),
        )
      expect(event).toMatchObject({ targetType: 'project', targetId: w.vg.id })
      expect(event?.after).toMatchObject({ unitKind: 'House', sizeSqm: '180.00' })
    }))

  it('starts a type that says no finish with the Settings → Sales default; null stays not stated', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      await w
        .as(w.olumide.user)
        .sales.settings.update({
          expectedVersion: 0,
          discountLimitPercent: '5',
          defaultFinishState: 'semi_finished',
        })
      const client = w.as(w.grace.user)
      const base = { projectId: w.vg.id, kind: 'house' as const, sizeSqm: '180' }
      const unsaid = await client.sales.unitTypes.create({ ...base, name: '3-bed terrace' })
      const notStated = await client.sales.unitTypes.create({
        ...base,
        name: '4-bed terrace',
        finishState: null,
      })
      const chosen = await client.sales.unitTypes.create({
        ...base,
        name: '5-bed duplex',
        finishState: 'finished',
      })
      expect([unsaid.finishState, notStated.finishState, chosen.finishState]).toEqual([
        'semi_finished',
        null,
        'finished',
      ])
    }))

  it('keeps the finish (the price sheet prints it), changes it and clears it, audited', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const client = w.as(w.grace.user)
      const type = await client.sales.unitTypes.create({
        projectId: w.vg.id,
        name: '4-bed terrace',
        kind: 'house',
        sizeSqm: '220',
        finishState: 'semi_finished',
      })
      expect(type.finishState).toBe('semi_finished')
      const finished = await client.sales.unitTypes.update({ id: type.id, finishState: 'finished' })
      expect(finished.finishState).toBe('finished')
      const cleared = await client.sales.unitTypes.update({ id: type.id, finishState: null })
      expect(cleared.finishState).toBeNull()
      const events = await tx
        .select({ after: auditEvents.after })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.unit_type.updated'),
          ),
        )
      expect(JSON.stringify(events)).toContain('Finished')
      await expect(
        client.sales.unitTypes.create({
          projectId: w.vg.id,
          name: 'Shell',
          kind: 'house',
          sizeSqm: '100',
          finishState: 'painted' as never,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it('refuses a name the project has in any case, and a 31st type', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      await createUnitType(tx, w.org, w.vg)
      const client = w.as(w.grace.user)
      const input = { projectId: w.vg.id, kind: 'house' as const, sizeSqm: '100' }
      await expect(
        client.sales.unitTypes.create({ ...input, name: '3-BED TERRACE' }),
      ).rejects.toMatchObject({
        message: '3-bed terrace is already a unit type in this project.',
        data: { reason: 'type_name_taken' },
      })
      for (let i = 2; i <= 30; i++) await createUnitType(tx, w.org, w.vg, { name: `Type ${i}` })
      await expect(
        client.sales.unitTypes.create({ ...input, name: 'Type 31' }),
      ).rejects.toMatchObject({ data: { reason: 'too_many_types' } })
    }))

  it('changes a type’s size without changing its units', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const {
        units: [unit],
      } = await createUnits(tx, w.org, w.vg, { type })
      const out = await w.as(w.grace.user).sales.unitTypes.update({ id: type.id, sizeSqm: '185' })
      expect(out).toMatchObject({ sizeSqm: '185.00', unitCount: 1 })
      const [row] = await tx
        .select()
        .from(units)
        .where(eq(units.id, unit?.id ?? ''))
      expect(row?.sizeSqm).toBe('180.00')
    }))

  it('removes an unused type, and refuses one units or prices use', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const used = await createUnitType(tx, w.org, w.vg)
      await createUnits(tx, w.org, w.vg, { type: used, count: 40 })
      const priced = await createUnitType(tx, w.org, w.vg, { name: '4-bed terrace' })
      await createPriceList(tx, w.org, w.vg, { prices: [{ typeId: priced.id, price: '98000000' }] })
      const spare = await createUnitType(tx, w.org, w.vg, { name: 'Shop' })
      const client = w.as(w.grace.user)
      await expect(client.sales.unitTypes.remove({ id: used.id })).rejects.toMatchObject({
        message: "3-bed terrace has 40 units. It can't be removed.",
        data: { reason: 'type_in_use' },
      })
      await expect(client.sales.unitTypes.remove({ id: priced.id })).rejects.toMatchObject({
        data: { reason: 'type_in_use' },
      })
      await client.sales.unitTypes.remove({ id: spare.id })
      expect(await tx.select().from(unitTypes).where(eq(unitTypes.id, spare.id))).toEqual([])
    }))
})
