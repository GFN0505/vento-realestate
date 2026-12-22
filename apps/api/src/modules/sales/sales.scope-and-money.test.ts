import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, priceListCharges, priceListPrices, priceLists, units } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createPriceList, createUnits, createUnitType } from '@/test/factories'
import { IN_8_WEEKS, salesWorld } from './sales.test-world'

// Gaps beside the existing suites: ids of another project of the same company (not only another
// organization), money limits of numeric(14,2) / numeric(7,4), and archive and restore edges.

async function world(tx: Parameters<typeof salesWorld>[0]) {
  const w = await salesWorld(tx)
  const type = await createUnitType(tx, w.org, w.vg)
  const pvType = await createUnitType(tx, w.org, w.pv)
  const { units: mine } = await createUnits(tx, w.org, w.vg, {
    type,
    numbers: ['A-01', 'A-02'],
  })
  const { units: theirs } = await createUnits(tx, w.org, w.pv, { type: pvType, numbers: ['P-01'] })
  const archived = await createUnits(tx, w.org, w.vg, { type, numbers: ['A-09'], archived: true })
  return {
    ...w,
    type,
    pvType,
    a01: mine[0],
    a02: mine[1],
    p01: theirs[0],
    a09: archived.units[0],
    client: w.as(w.grace.user),
  }
}

const base = { name: 'Phase 3 prices', effectiveFrom: IN_8_WEEKS }

describe('price lists: subjects must be this project’s', () => {
  it('refuses a price on a type of another project in the same organization', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await expect(
        w.client.sales.priceLists.create({
          projectId: w.vg.id,
          ...base,
          prices: [{ typeId: w.pvType.id, price: '1000000' }],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await tx.select().from(priceLists).where(eq(priceLists.projectId, w.vg.id))).toEqual(
        [],
      )
    }))

  it('refuses a unit price on a unit of another project, and on an archived unit', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const priced = (unit: typeof w.p01) =>
        w.client.sales.priceLists.create({
          projectId: w.vg.id,
          ...base,
          prices: [{ typeId: w.type.id, price: '1000000' }],
          unitPrices: [{ unitId: unit?.id ?? '', price: '1000000' }],
        })
      await expect(priced(w.p01)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // An archived unit of this project is named (review fix 8).
      await expect(priced(w.a09)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'unit_archived_priced' },
      })
    }))

  it('refuses the same subjects when updating a draft, leaving its prices as they were', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const draft = await w.client.sales.priceLists.create({
        projectId: w.vg.id,
        ...base,
        prices: [{ typeId: w.type.id, price: '1000000' }],
      })
      await expect(
        w.client.sales.priceLists.update({
          id: draft.id,
          expectedVersion: 1,
          ...base,
          prices: [{ typeId: w.pvType.id, price: '2000000' }],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const rows = await tx
        .select()
        .from(priceListPrices)
        .where(eq(priceListPrices.priceListId, draft.id))
      expect(rows.map((r) => r.price)).toEqual(['1000000.00'])
    }))

  it('refuses moving a unit to a type of another project', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await expect(
        w.client.sales.units.update({
          id: w.a01?.id ?? '',
          expectedVersion: 1,
          typeId: w.pvType.id,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('answers not found for a mixed batch of own and foreign unit ids, changing none', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await expect(
        w.client.sales.units.setReleased({
          ids: [w.a01?.id ?? '', '0190a000-0000-7000-8000-000000000000'],
          released: false,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const [row] = await tx
        .select()
        .from(units)
        .where(eq(units.id, w.a01?.id ?? ''))
      expect(row).toMatchObject({ status: 'available', version: 1 })
    }))

  it('keeps Funmi out of Victoria Gardens’ units, prices and types on every id', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const draft = await createPriceList(tx, w.org, w.vg, {
        effectiveFrom: IN_8_WEEKS,
        prices: [{ typeId: w.type.id, price: '1000' }],
      })
      const funmi = w.as(w.funmi.user)
      const id = w.a01?.id ?? ''
      const calls = [
        funmi.sales.units.get({ id }),
        funmi.sales.units.activity({ id }),
        funmi.sales.units.update({ id, expectedVersion: 1, notes: 'x' }),
        funmi.sales.units.archive({ id }),
        funmi.sales.units.restore({ id }),
        funmi.sales.units.setReleased({ ids: [id], released: false }),
        funmi.sales.unitTypes.update({ id: w.type.id, sizeSqm: '1' }),
        funmi.sales.unitTypes.remove({ id: w.type.id }),
        funmi.sales.priceLists.get({ id: draft.id }),
        funmi.sales.priceLists.update({ id: draft.id, expectedVersion: 1, ...base }),
        funmi.sales.priceLists.remove({ id: draft.id }),
        funmi.sales.priceLists.send({ id: draft.id, expectedVersion: 1 }),
      ]
      for (const call of await Promise.allSettled(calls)) {
        expect(call).toMatchObject({ status: 'rejected', reason: { code: 'NOT_FOUND' } })
      }
      const [still] = await tx.select().from(units).where(eq(units.id, id))
      expect(still).toMatchObject({ status: 'available', version: 1, archivedAt: null })
    }))
})

describe('price lists: money limits', () => {
  const create = (w: Awaited<ReturnType<typeof world>>, over: object) =>
    w.client.sales.priceLists.create({
      projectId: w.vg.id,
      ...base,
      prices: [{ typeId: w.type.id, price: '1000000' }],
      ...over,
    })

  it('stores the largest price numeric(14,2) holds and refuses one more digit', async () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const out = await create(w, { prices: [{ typeId: w.type.id, price: '999999999999.99' }] })
      expect(out.prices[0]?.price).toBe('999999999999.99')
      await tx.delete(priceLists).where(eq(priceLists.id, out.id))
      await expect(
        create(w, { prices: [{ typeId: w.type.id, price: '1000000000000' }] }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it('refuses a price with a third decimal, a negative price and a price of zero', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      for (const price of ['85000000.005', '-1', '0', '0.00', '1e6', '']) {
        await expect(
          create(w, { prices: [{ typeId: w.type.id, price }] }),
          price,
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      }
    }))

  it('normalises a whole-naira price to 2 decimals', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const out = await create(w, { prices: [{ typeId: w.type.id, price: '85000000.5' }] })
      expect(out.prices[0]?.price).toBe('85000000.50')
    }))

  it('keeps a percent charge to 4 decimals and a fixed charge to the kobo', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const out = await create(w, {
        charges: [
          { name: 'Legal fee', basis: 'percent', percent: '2.5', due: 'with_deposit' },
          { name: 'Survey', basis: 'fixed', amount: '150000.5', due: 'with_last_instalment' },
          { name: 'Levy', basis: 'percent', percent: '100', due: 'with_deposit' },
        ],
      })
      expect(out.charges.map((c) => [c.basis, c.amount, c.percent])).toEqual([
        ['percent', null, '2.5000'],
        ['fixed', '150000.50', null],
        ['percent', null, '100.0000'],
      ])
      const stored = await tx.select().from(priceListCharges)
      expect(stored.filter((c) => c.basis === 'fixed').every((c) => c.percent === null)).toBe(true)
    }))

  it('refuses a charge percent of 0, over 100, or past 4 decimals, and a charge with both terms', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const bad = [
        { name: 'A', basis: 'percent', percent: '0', due: 'with_deposit' },
        { name: 'A', basis: 'percent', percent: '100.0001', due: 'with_deposit' },
        { name: 'A', basis: 'percent', percent: '5.12345', due: 'with_deposit' },
        { name: 'A', basis: 'fixed', amount: '0', due: 'with_deposit' },
        { name: 'A', basis: 'fixed', amount: '10', percent: '5', due: 'with_deposit' },
        { name: 'A', basis: 'percent', amount: '10', percent: '5', due: 'with_deposit' },
      ]
      for (const charge of bad) {
        await expect(
          create(w, { charges: [charge] }),
          JSON.stringify(charge),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      }
      expect(
        await tx.select().from(priceLists).where(eq(priceLists.organizationId, w.org.id)),
      ).toEqual([])
    }))

  it('refuses an 11th charge and a type priced twice', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const charge = (i: number) => ({
        name: `Fee ${i}`,
        basis: 'fixed' as const,
        amount: '1000',
        due: 'with_deposit' as const,
      })
      await expect(
        create(w, { charges: Array.from({ length: 11 }, (_, i) => charge(i)) }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(
        create(w, {
          prices: [
            { typeId: w.type.id, price: '1000' },
            { typeId: w.type.id, price: '2000' },
          ],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})

describe('units: archive and restore', () => {
  it('refuses editing and holding back an archived unit, and restoring makes it editable again', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = w.a09?.id ?? ''
      await expect(
        w.client.sales.units.update({ id, expectedVersion: 1, notes: 'x' }),
      ).rejects.toMatchObject({ data: { reason: 'unit_archived' } })
      const held = await w.client.sales.units.setReleased({ ids: [id], released: false })
      expect(held).toMatchObject({ changed: [], refused: [{ id, number: 'A-09' }] })
      await w.as(w.olumide.user).sales.units.restore({ id })
      const out = await w.client.sales.units.update({ id, expectedVersion: 2, notes: 'x' })
      expect(out.notes).toBe('x')
    }))

  it('writes one audit event per real archive or restore, and none for a repeat', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = w.a01?.id ?? ''
      for (const call of ['archive', 'archive', 'restore', 'restore'] as const) {
        await w.as(w.olumide.user).sales.units[call]({ id })
      }
      const events = await tx.select().from(auditEvents).where(eq(auditEvents.targetId, id))
      expect(events.map((e) => e.action).sort()).toEqual([
        'sales.unit.archived',
        'sales.unit.restored',
      ])
      const [row] = await tx.select().from(units).where(eq(units.id, id))
      expect(row).toMatchObject({ archivedAt: null, archivedByUserId: null, version: 3 })
    }))

  it('keeps an archived unit’s number taken, so a bulk run skips it and an edit refuses it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const out = await w.client.sales.units.bulkCreate({
        projectId: w.vg.id,
        rows: [{ from: 'a-09', typeId: w.type.id }],
      })
      expect(out).toMatchObject({ created: 0, skipped: ['A-09'] })
      await expect(
        w.client.sales.units.update({ id: w.a02?.id ?? '', expectedVersion: 1, number: 'a-09' }),
      ).rejects.toMatchObject({ data: { reason: 'number_taken' } })
    }))

  it('refuses a viewer, and a sales manager without delete, from archiving; the owner may', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const id = w.a01?.id ?? ''
      await expect(w.as(w.viewer.user).sales.units.archive({ id })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await expect(w.client.sales.units.archive({ id })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      await expect(w.as(w.olumide.user).sales.units.archive({ id })).resolves.toBeDefined()
    }))
})
