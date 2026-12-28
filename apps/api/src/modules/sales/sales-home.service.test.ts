import { and, desc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createEncumbrance,
  createParcel,
  createPriceList,
  createProject,
  createUnits,
  createUnitType,
} from '@/test/factories'
import { salesWorld, TODAY } from './sales.test-world'

// The Sales home (plan §7, question 7): Units available = available, not archived, not blocked,
// valued at list prices with unpriced ones counted; the Availability panel per project. Both
// follow the company and project filters within the viewer's scope.

async function world(tx: DbOrTx) {
  const w = await salesWorld(tx)
  const t3 = await createUnitType(tx, w.org, w.vg)
  const t4 = await createUnitType(tx, w.org, w.vg, { name: '4-bed terrace' })
  await createUnits(tx, w.org, w.vg, { type: t3, count: 3 })
  await createUnits(tx, w.org, w.vg, { type: t4, numbers: ['C-01', 'C-02'] })
  await createUnits(tx, w.org, w.vg, { type: t3, numbers: ['B-01'], status: 'subscribed' })
  await createUnits(tx, w.org, w.vg, { type: t3, numbers: ['B-02'], status: 'not_released' })
  await createUnits(tx, w.org, w.vg, { type: t3, numbers: ['B-03'], archived: true })
  await createPriceList(tx, w.org, w.vg, {
    status: 'approved',
    effectiveFrom: TODAY,
    prices: [{ typeId: t3.id, price: '85000000.00' }],
  })
  const pvType = await createUnitType(tx, w.org, w.pv, { name: '3-bed flat' })
  await createUnits(tx, w.org, w.pv, { type: pvType, numbers: ['P-01', 'P-02'] })
  await createPriceList(tx, w.org, w.pv, {
    status: 'approved',
    effectiveFrom: TODAY,
    prices: [{ typeId: pvType.id, price: '82320000.00' }],
  })
  // Abuja Heights, on land under a caveat: its units don't count as available.
  const abuja = await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Abuja Heights' })
  const plot = await createParcel(tx, w.org, { entityId: w.victoria.id, name: 'P-0018' })
  await tx.execute(sql`insert into project_parcels (organization_id, project_id, parcel_id,
    linked_by_user_id) values (${w.org.id}, ${abuja.id}, ${plot.id}, ${w.org.owner.id})`)
  await createEncumbrance(tx, w.org, plot, { type: 'caveat' })
  await createUnits(tx, w.org, abuja, { count: 4 })
  return { ...w, abuja }
}

describe('sales.home', () => {
  it('counts what can be sold today, valued at list prices, noting the unpriced', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const home = await w.as(w.grace.user).sales.home({})
      expect(home.unitsAvailable).toEqual({
        count: 7,
        // 3 × ₦85m + 2 × ₦82.32m; the two 4-bed terraces have no price.
        value: '419640000.00',
        unpriced: 2,
        byProject: [
          { id: w.vg.id, name: 'Victoria Gardens Phase 2', count: 5, value: '255000000.00' },
          { id: w.pv.id, name: 'Parkview Residences', count: 2, value: '164640000.00' },
        ],
      })
      expect(home.availability).toEqual([
        {
          projectId: w.vg.id,
          name: 'Victoria Gardens Phase 2',
          available: 5,
          reserved: 0,
          sold: 1,
          notReleased: 1,
          blocked: 0,
          total: 7,
        },
        {
          projectId: w.abuja.id,
          name: 'Abuja Heights',
          available: 0,
          reserved: 0,
          sold: 0,
          notReleased: 0,
          blocked: 4,
          total: 4,
        },
        expect.objectContaining({ projectId: w.pv.id, available: 2, total: 2 }),
      ])
      expect(home.more).toBe(0)
    }))

  it('follows the company and project filters', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const client = w.as(w.grace.user)
      const parkview = await client.sales.home({ entityId: w.parkview.id })
      expect(parkview.unitsAvailable.count).toBe(2)
      expect(parkview.availability.map((a) => a.name)).toEqual(['Parkview Residences'])
      const vg = await client.sales.home({ projectId: w.vg.id })
      expect(vg.unitsAvailable).toMatchObject({ count: 5, unpriced: 2 })
    }))

  it('shows Funmi only Parkview and Halima only her project, outside scope empty', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const funmi = await w.as(w.funmi.user).sales.home({})
      expect(funmi.availability.map((a) => a.name)).toEqual(['Parkview Residences'])
      expect((await w.as(w.funmi.user).sales.home({ projectId: w.vg.id })).availability).toEqual([])
      const halima = await w.as(w.halima.user).sales.home({})
      expect(halima.availability.map((a) => a.name)).toEqual(['Victoria Gardens Phase 2'])
      expect(halima.unitsAvailable.count).toBe(5)
    }))
})

describe('sales.settings', () => {
  it('reads the defaults, saves the discount limit, audited, and refuses a stale save', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const owner = w.as(w.olumide.user)
      expect(await owner.sales.settings.get({})).toEqual({
        discountLimitPercent: '5.00',
        holdHours: 72,
        offerDays: 7,
        fxTolerancePercent: '5.00',
        holdLimit: 10,
        defaultFinishState: null,
        allocationThresholdPercent: 50,
        version: 0,
        can: { edit: true },
      })
      const saved = await owner.sales.settings.update({
        expectedVersion: 0,
        discountLimitPercent: '7',
      })
      expect(saved).toEqual({
        discountLimitPercent: '7.00',
        holdHours: 72,
        offerDays: 7,
        fxTolerancePercent: '5.00',
        holdLimit: 10,
        defaultFinishState: null,
        allocationThresholdPercent: 50,
        version: 1,
        can: { edit: true },
      })
      // Slice 3: the hold and offer lengths, left out = unchanged.
      const longer = await owner.sales.settings.update({
        expectedVersion: 1,
        discountLimitPercent: '7',
        holdHours: 48,
        offerDays: 10,
      })
      expect(longer).toMatchObject({ holdHours: 48, offerDays: 10, version: 2 })
      // Slice 6: the allocation threshold, audited before → after like the rest.
      const higher = await owner.sales.settings.update({
        expectedVersion: 2,
        discountLimitPercent: '7',
        allocationThresholdPercent: 60,
      })
      expect(higher).toMatchObject({ allocationThresholdPercent: 60, holdHours: 48, version: 3 })
      const [audit] = await tx
        .select({ before: auditEvents.before, after: auditEvents.after })
        .from(auditEvents)
        // This organization's only: committed tests in other files write their own.
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.settings.updated'),
          ),
        )
        .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
        .limit(1)
      expect(audit).toEqual({
        before: { allocationThresholdPercent: 50 },
        after: { allocationThresholdPercent: 60 },
      })
      await expect(
        owner.sales.settings.update({ expectedVersion: 1, discountLimitPercent: '6' }),
      ).rejects.toMatchObject({ data: { reason: 'stale', changedByName: 'Olumide Bankole' } })
      expect(await w.as(w.grace.user).sales.settings.get({})).toMatchObject({
        discountLimitPercent: '7.00',
        can: { edit: false },
      })
    }))

  it('refuses an admin limited to some companies (organization-wide)', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      await expect(
        w.as(w.funmi.user).sales.settings.update({ expectedVersion: 0, discountLimitPercent: '7' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'all_entities_required' } })
      expect((await w.as(w.funmi.user).sales.settings.get({})).can.edit).toBe(false)
    }))
})
