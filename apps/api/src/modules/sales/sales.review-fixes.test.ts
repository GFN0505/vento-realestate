import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { approvalRequests, auditEvents, priceLists, salesSettings } from '@/db/schema'
import { uniqueSuffix, withRollback } from '@/test/db'
import {
  createEncumbrance,
  createOrganization,
  createParcel,
  createPriceList,
  createUnits,
  createUnitType,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { createPriceList as draftList, sendPriceList } from './price-lists.service'
import { defaultPriceRule, IN_8_WEEKS, salesWorld, TODAY } from './sales.test-world'

// The PR 1 review fixes, each with its test.

describe('units.update and the list price (decision 0040)', () => {
  it('refuses a type change that would change the unit’s list price', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const t3 = await createUnitType(tx, w.org, w.vg)
      const t4 = await createUnitType(tx, w.org, w.vg, { name: '4-bed terrace' })
      const {
        units: [a14],
      } = await createUnits(tx, w.org, w.vg, { type: t3, numbers: ['A-14'] })
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [
          { typeId: t3.id, price: '85000000.00' },
          { typeId: t4.id, price: '98000000.00' },
        ],
      })
      await expect(
        w
          .as(w.grace.user)
          .sales.units.update({ id: a14?.id ?? '', expectedVersion: 1, typeId: t4.id }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message:
          'Making A-14 a 4-bed terrace would change its list price from ₦85,000,000 to ₦98,000,000. Prices change only through a price list.',
        data: { reason: 'type_changes_price' },
      })
    }))

  it('allows a type change that keeps the price, recording the list price before and after', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const t3 = await createUnitType(tx, w.org, w.vg)
      const corner = await createUnitType(tx, w.org, w.vg, { name: '3-bed corner terrace' })
      const {
        units: [a01],
      } = await createUnits(tx, w.org, w.vg, { type: t3, numbers: ['A-01'] })
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [{ typeId: t3.id, price: '85000000.00' }],
        // The unit's own price wins whatever its type.
        unitPrices: [{ unitId: a01?.id ?? '', price: '90000000.00' }],
      })
      const out = await w
        .as(w.grace.user)
        .sales.units.update({ id: a01?.id ?? '', expectedVersion: 1, typeId: corner.id })
      expect(out).toMatchObject({
        type: { name: '3-bed corner terrace' },
        listPrice: '90000000.00',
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
        before: { type: '3-bed terrace', listPrice: '90000000.00' },
        after: { type: '3-bed corner terrace', listPrice: '90000000.00' },
      })
    }))
})

describe('the unlink refusal with archived units (question 8)', () => {
  it('still refuses unlinking a blocked parcel when every unit is archived', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const plot = await createParcel(tx, w.org, { entityId: w.victoria.id })
      await tx.execute(sql`insert into project_parcels (organization_id, project_id, parcel_id,
        linked_by_user_id) values (${w.org.id}, ${w.vg.id}, ${plot.id}, ${w.org.owner.id})`)
      await createEncumbrance(tx, w.org, plot, { type: 'caveat' })
      await createUnits(tx, w.org, w.vg, { count: 3, archived: true })
      await expect(
        w.as(w.olumide.user).projects.parcels.unlink({ projectId: w.vg.id, parcelId: plot.id }),
      ).rejects.toMatchObject({ data: { reason: 'parcel_blocks_units' } })
    }))
})

describe('a late approval', () => {
  it('expires instead of jumping over a list approved for a day in between, with the reason', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      await defaultPriceRule(tx, w.org)
      const type = await createUnitType(tx, w.org, w.vg)
      const maker = await w.ctxOf(w.grace.user)
      const list = await draftList(
        maker,
        {
          projectId: w.vg.id,
          name: 'Phase 3 prices',
          effectiveFrom: addDays(TODAY, 1),
          note: null,
          prices: [{ typeId: type.id, price: '92000000.00' }],
          unitPrices: [],
          charges: [],
        },
        TODAY,
      )
      const out = await sendPriceList(
        maker,
        { id: list.id, expectedVersion: list.version, reason: 'New phase' },
        TODAY,
      )
      const requestId = out.list.waiting?.requestId ?? ''
      // The request waited: its date is now 5 days ago, and a list approved meanwhile starts 2 days ago.
      await tx
        .update(priceLists)
        .set({ effectiveFrom: addDays(TODAY, -5) })
        .where(eq(priceLists.id, list.id))
      await createPriceList(tx, w.org, w.vg, {
        name: 'Phase 2b prices',
        status: 'approved',
        effectiveFrom: addDays(TODAY, -2),
      })
      await expect(
        w.as(w.aisha.user).approvals.decide({ requestId, decision: 'approve' }),
      ).rejects.toMatchObject({ data: { reason: 'approval_stale' } })
      const [request] = await tx
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, requestId))
      expect(request?.status).toBe('expired')
      const [expired] = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.action, 'approval.expired'), eq(auditEvents.targetId, list.id)))
      expect(expired?.metadata).toMatchObject({ endedReason: 'stale' })
      expect((expired?.metadata as { note?: string } | null)?.note).toMatch(
        /^Phase 2b prices already start on /,
      )
    }))
})

describe('sales.units.setReleased audits', () => {
  it('writes one event per unit held back, in one batch', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const { units } = await createUnits(tx, w.org, w.vg, { count: 40 })
      const out = await w.as(w.grace.user).sales.units.setReleased({
        ids: units.map((u) => u.id),
        released: false,
      })
      expect(out.changed).toHaveLength(40)
      const events = await tx
        .select({ metadata: auditEvents.metadata, label: auditEvents.targetLabel })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.unit.held_back'),
          ),
        )
      expect(events).toHaveLength(40)
      expect(events[0]?.metadata).toMatchObject({ batch: 40, projectId: w.vg.id })
    }))
})

describe('price lists and archived units', () => {
  it('names an archived unit priced on a draft', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      const {
        units: [gone],
      } = await createUnits(tx, w.org, w.vg, { type, numbers: ['A-14'], archived: true })
      await expect(
        w.as(w.grace.user).sales.priceLists.create({
          projectId: w.vg.id,
          name: 'Phase 3 prices',
          effectiveFrom: IN_8_WEEKS,
          prices: [{ typeId: type.id, price: '92000000' }],
          unitPrices: [{ unitId: gone?.id ?? '', price: '97000000' }],
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'A-14 is archived. Remove its price, or restore it first.',
        data: { reason: 'unit_archived_priced' },
      })
    }))
})

describe('totals above ₦1tn', () => {
  it('sums Home’s value past numeric(14,2) without failing', () =>
    withRollback(async (tx) => {
      const w = await salesWorld(tx)
      const type = await createUnitType(tx, w.org, w.vg)
      await createUnits(tx, w.org, w.vg, { type, count: 3 })
      await createPriceList(tx, w.org, w.vg, {
        status: 'approved',
        effectiveFrom: TODAY,
        prices: [{ typeId: type.id, price: '999999999999.00' }],
      })
      const home = await w.as(w.grace.user).sales.home({})
      expect(home.unitsAvailable).toMatchObject({ count: 3, value: '2999999999997.00' })
      const preview = await w.as(w.grace.user).sales.units.preview({
        projectId: w.vg.id,
        rows: [{ from: 'B-01', to: 'B-03', typeId: type.id }],
      })
      expect(preview.totalValue).toBe('2999999999997.00')
    }))
})

describe('sales settings, the first save twice at once', { timeout: 30_000 }, () => {
  it('saves one and tells the other it is stale, never a 500', async () => {
    const org = await createOrganization(db, {
      name: `Race settings ${uniqueSuffix()}`.slice(0, 80),
    })
    const save = (percent: string) =>
      clientAs(db, org.owner, { activeOrganizationId: org.id }).client.sales.settings.update({
        expectedVersion: 0,
        discountLimitPercent: percent,
      })
    const results = await Promise.allSettled([save('6'), save('7')])
    const outcomes = results.map((r) =>
      r.status === 'fulfilled'
        ? 'ok'
        : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason}`,
    )
    expect(outcomes.sort()).toEqual(['CONFLICT:stale', 'ok'])
    const rows = await db
      .select()
      .from(salesSettings)
      .where(eq(salesSettings.organizationId, org.id))
    expect(rows).toHaveLength(1)
  })
})
