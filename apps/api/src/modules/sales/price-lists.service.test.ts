import { addDays, raiseBy } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, priceListCharges, priceListPrices, priceLists } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { createPriceList, createUnits, createUnitType } from '@/test/factories'
import { IN_8_WEEKS, IN_A_WEEK, salesWorld, TODAY } from './sales.test-world'

// Price lists (plan §11 "Price lists"): one draft per project, past and taken dates refused,
// edits refused while waiting and once approved, Schedule next phase values from the shared rule.

async function world(tx: Parameters<typeof salesWorld>[0]) {
  const w = await salesWorld(tx)
  const t3 = await createUnitType(tx, w.org, w.vg)
  const t4 = await createUnitType(tx, w.org, w.vg, { name: '4-bed terrace', sizeSqm: '220.00' })
  const { units } = await createUnits(tx, w.org, w.vg, { type: t3, numbers: ['A-01', 'A-02'] })
  const a01 = units[0]
  if (!a01) throw new Error('unit missing')
  const draft = {
    projectId: w.vg.id,
    name: 'Phase 3 prices',
    effectiveFrom: IN_8_WEEKS,
    note: 'Roof slab complete; comparables up 9%',
    prices: [
      { typeId: t3.id, price: '92000000' },
      { typeId: t4.id, price: '106000000' },
    ],
    unitPrices: [{ unitId: a01.id, price: '97000000' }],
    charges: [
      { name: 'Legal fee', basis: 'percent' as const, percent: '5', due: 'with_deposit' as const },
    ],
  }
  return { ...w, t3, t4, a01, draft, client: w.as(w.grace.user) }
}

describe('sales.priceLists.create and update', () => {
  it('drafts a list with prices, a unit premium and a charge, and the change from current', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [{ typeId: w.t3.id, price: '85000000.00' }],
      })
      const out = await w.client.sales.priceLists.create(w.draft)
      expect(out).toMatchObject({
        status: 'draft',
        phase: null,
        effectiveFrom: IN_8_WEEKS,
        waiting: null,
        missingTypes: [],
        repricesAvailable: 2,
        can: { edit: true, send: true, delete: true },
      })
      expect(
        out.prices.map((p) => [p.type.name, p.price, p.currentPrice, p.changePercent]),
      ).toEqual([
        ['3-bed terrace', '92000000.00', '85000000.00', '+8.2%'],
        ['4-bed terrace', '106000000.00', null, 'new'],
      ])
      expect(out.unitPrices).toEqual([
        { unit: { id: w.a01.id, number: 'A-01' }, price: '97000000.00', typePrice: '92000000.00' },
      ])
      expect(out.charges).toEqual([
        {
          position: 1,
          name: 'Legal fee',
          basis: 'percent',
          amount: null,
          percent: '5.0000',
          due: 'with_deposit',
        },
      ])
    }))

  it('warns about a type left without a price', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const out = await w.client.sales.priceLists.create({
        ...w.draft,
        prices: w.draft.prices.slice(0, 1),
      })
      expect(out.missingTypes).toEqual([
        {
          id: w.t4.id,
          name: '4-bed terrace',
          message: "4-bed terrace has no price. Its units can't be sold under this list.",
        },
      ])
    }))

  it('allows one draft per project', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await w.client.sales.priceLists.create(w.draft)
      await expect(
        w.client.sales.priceLists.create({ ...w.draft, name: 'Phase 4 prices' }),
      ).rejects.toMatchObject({
        message: 'Phase 3 prices is already a draft for this project. Open it.',
        data: { reason: 'draft_exists' },
      })
    }))

  it('refuses a past date and a date an approved list has, at create, update and send', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createPriceList(tx, w.org, w.vg, { status: 'approved', effectiveFrom: IN_A_WEEK })
      const past = { ...w.draft, effectiveFrom: addDays(TODAY, -1) }
      await expect(w.client.sales.priceLists.create(past)).rejects.toMatchObject({
        message: 'Pick today or a later date.',
        data: { reason: 'past_date' },
      })
      await expect(
        w.client.sales.priceLists.create({ ...w.draft, effectiveFrom: IN_A_WEEK }),
      ).rejects.toMatchObject({ data: { reason: 'date_taken' } })
      const draft = await w.client.sales.priceLists.create(w.draft)
      const { projectId: _, ...fields } = w.draft
      await expect(
        w.client.sales.priceLists.update({
          id: draft.id,
          expectedVersion: 1,
          ...fields,
          effectiveFrom: IN_A_WEEK,
        }),
      ).rejects.toMatchObject({ data: { reason: 'date_taken' } })
      // A draft whose date passed while it sat: sending refuses it.
      await tx
        .update(priceLists)
        .set({ effectiveFrom: addDays(TODAY, -2) })
        .where(eq(priceLists.id, draft.id))
      await expect(
        w.client.sales.priceLists.send({ id: draft.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ data: { reason: 'past_date' } })
    }))

  it('replaces the prices and charges on update, audited, and refuses a stale version', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const draft = await w.client.sales.priceLists.create(w.draft)
      const { projectId: _, ...fields } = w.draft
      const updated = await w.client.sales.priceLists.update({
        id: draft.id,
        expectedVersion: 1,
        ...fields,
        unitPrices: [],
        charges: [],
      })
      expect(updated).toMatchObject({ version: 2, unitPrices: [], charges: [] })
      await expect(
        w
          .as(w.olumide.user)
          .sales.priceLists.update({ id: draft.id, expectedVersion: 1, ...fields }),
      ).rejects.toMatchObject({ data: { reason: 'stale', changedByName: 'Grace Umeh' } })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, draft.id),
            eq(auditEvents.action, 'sales.price_list.updated'),
          ),
        )
      expect(event?.before).toEqual({
        unitPrices: 'A-01 ₦97,000,000',
        charges: 'Legal fee · 5% · with the deposit',
      })
      expect(event?.after).toEqual({ unitPrices: null, charges: null })
    }))

  it('deletes a draft with its prices and charges', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const draft = await w.client.sales.priceLists.create(w.draft)
      await w.client.sales.priceLists.remove({ id: draft.id })
      expect(await tx.select().from(priceLists).where(eq(priceLists.id, draft.id))).toEqual([])
      expect(
        await tx.select().from(priceListPrices).where(eq(priceListPrices.priceListId, draft.id)),
      ).toEqual([])
      expect(
        await tx.select().from(priceListCharges).where(eq(priceListCharges.priceListId, draft.id)),
      ).toEqual([])
    }))

  it('refuses changing or deleting an approved list, in the service and the database', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const approved = await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [{ typeId: w.t3.id, price: '85000000.00' }],
      })
      const { projectId: _, ...fields } = w.draft
      await expect(
        w.client.sales.priceLists.update({ id: approved.id, expectedVersion: 1, ...fields }),
      ).rejects.toMatchObject({
        message: "Approved prices don't change. Schedule the next phase instead.",
        data: { reason: 'prices_locked' },
      })
      await expect(w.client.sales.priceLists.remove({ id: approved.id })).rejects.toMatchObject({
        data: { reason: 'prices_locked' },
      })
      const raw = tx
        .update(priceListPrices)
        .set({ price: '1.00' })
        .where(eq(priceListPrices.priceListId, approved.id))
      await expect(raw).rejects.toSatisfy((e) => isGuardViolation(e, 'price_lists_approved_frozen'))
    }))

  it('refuses sending a list with no price', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const draft = await w.client.sales.priceLists.create({
        ...w.draft,
        prices: [],
        unitPrices: [],
      })
      await expect(
        w.client.sales.priceLists.send({ id: draft.id, expectedVersion: 1 }),
      ).rejects.toMatchObject({ data: { reason: 'no_prices' } })
    }))

  it('takes Schedule next phase values from the shared rule (8% to ₦1,000,000)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const current = {
        '3-bed terrace': '85000000.00',
        '4-bed terrace': '98000000.00',
        'A-01': '90000000.00',
      }
      const raised = Object.values(current).map((p) => raiseBy(p, '8', '1000000.00'))
      expect(raised).toEqual(['92000000.00', '106000000.00', '97000000.00'])
      const out = await w.client.sales.priceLists.create(w.draft)
      expect(out.prices.map((p) => p.price)).toEqual(raised.slice(0, 2))
      expect(out.unitPrices[0]?.price).toBe(raised[2])
    }))
})

describe('sales.priceLists.list and overview', () => {
  it('reads the draft first, then lists by date, with their phases, as a matrix', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await createPriceList(tx, w.org, w.vg, {
        name: 'Phase 1 prices',
        status: 'approved',
        effectiveFrom: addDays(TODAY, -90),
        prices: [{ typeId: w.t3.id, price: '78000000.00' }],
      })
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [{ typeId: w.t3.id, price: '85000000.00' }],
      })
      await w.client.sales.priceLists.create(w.draft)
      const list = await w.client.sales.priceLists.list({ projectId: w.vg.id })
      expect(list.items.map((l) => [l.name, l.status, l.phase])).toEqual([
        ['Phase 3 prices', 'draft', null],
        ['Phase 2 prices', 'approved', 'current'],
        ['Phase 1 prices', 'approved', 'superseded'],
      ])
      const overview = await w.client.sales.priceLists.overview({ projectId: w.vg.id })
      expect(overview.columns.map((c) => [c.name, c.phase])).toEqual([
        ['Phase 1 prices', 'superseded'],
        ['Phase 2 prices', 'current'],
        ['Phase 3 prices', 'draft'],
      ])
      expect(overview.rows[0]).toMatchObject({
        type: { name: '3-bed terrace' },
        unitCount: 2,
        prices: ['78000000.00', '85000000.00', '92000000.00'],
        change: '+8.2%',
      })
      expect(overview.unitPrices).toEqual([
        { unit: { id: w.a01.id, number: 'A-01' }, prices: [null, null, '97000000.00'] },
      ])
    }))
})
