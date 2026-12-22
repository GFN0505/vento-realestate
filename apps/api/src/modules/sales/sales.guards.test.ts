import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  priceListCharges,
  priceListPrices,
  priceLists,
  projects,
  units,
  unitTypes,
} from '@/db/schema'
import { type GuardName, isGuardViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import {
  archiveEntityRow,
  createOrganization,
  createPriceList,
  createProject,
  createUnits,
  createUnitType,
} from '@/test/factories'
import { salesWorld, TODAY } from './sales.test-world'

// Every trigger in 0047 (plan §11 "Guards"): the services check first, so these prove a raw
// write or a forgotten path still can't break the rules.

/** Runs `write` in a savepoint and returns the guard it hit, so the test's transaction lives on. */
async function refusedBy(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx.transaction(async (inner) => write(inner)).catch((e: unknown) => e)
}

const hit = (error: unknown, guard: GuardName) => isGuardViolation(error, guard)

async function world(tx: DbOrTx) {
  const w = await salesWorld(tx)
  const type = await createUnitType(tx, w.org, w.vg)
  const {
    units: [unit],
  } = await createUnits(tx, w.org, w.vg, { type })
  const draft = await createPriceList(tx, w.org, w.vg, {
    name: 'Phase 3 prices',
    effectiveFrom: '2099-01-01',
    prices: [{ typeId: type.id, price: '92000000.00' }],
    charges: [{ name: 'Legal fee', basis: 'percent', percent: '5', due: 'with_deposit' }],
  })
  const approved = await createPriceList(tx, w.org, w.vg, {
    status: 'approved',
    effectiveFrom: TODAY,
    prices: [{ typeId: type.id, price: '85000000.00' }],
    charges: [{ name: 'Legal fee', basis: 'percent', percent: '5', due: 'with_deposit' }],
  })
  if (!unit) throw new Error('unit missing')
  return { ...w, type, unit, draft, approved }
}

describe('0047 sales guards', () => {
  it('refuses every write to Sales tables under an archived project or company', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await tx
        .update(projects)
        .set({ archivedAt: new Date(), archivedByUserId: w.org.owner.id })
        .where(eq(projects.id, w.vg.id))
      const writes: [string, (inner: DbOrTx) => Promise<unknown>][] = [
        [
          'unit_types',
          (i) => i.update(unitTypes).set({ name: 'X type' }).where(eq(unitTypes.id, w.type.id)),
        ],
        ['units', (i) => i.update(units).set({ notes: 'x' }).where(eq(units.id, w.unit.id))],
        [
          'price_lists',
          (i) => i.update(priceLists).set({ note: 'x' }).where(eq(priceLists.id, w.draft.id)),
        ],
        [
          'price_list_prices',
          (i) => i.delete(priceListPrices).where(eq(priceListPrices.priceListId, w.draft.id)),
        ],
        [
          'price_list_charges',
          (i) => i.delete(priceListCharges).where(eq(priceListCharges.priceListId, w.draft.id)),
        ],
      ]
      for (const [table, write] of writes) {
        expect(hit(await refusedBy(tx, write), 'sales_children_writable'), table).toBe(true)
      }
      await tx
        .update(projects)
        .set({ archivedAt: null, archivedByUserId: null })
        .where(eq(projects.id, w.vg.id))
      await archiveEntityRow(tx, w.victoria)
      const company = await refusedBy(tx, (i) =>
        i.update(units).set({ notes: 'x' }).where(eq(units.id, w.unit.id)),
      )
      expect(hit(company, 'sales_children_writable')).toBe(true)
    }))

  it('keeps approved lists, their prices and charges frozen; drafts change', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const frozen: [string, (inner: DbOrTx) => Promise<unknown>][] = [
        [
          'list update',
          (i) => i.update(priceLists).set({ note: 'x' }).where(eq(priceLists.id, w.approved.id)),
        ],
        ['list delete', (i) => i.delete(priceLists).where(eq(priceLists.id, w.approved.id))],
        [
          'price update',
          (i) =>
            i
              .update(priceListPrices)
              .set({ price: '1.00' })
              .where(eq(priceListPrices.priceListId, w.approved.id)),
        ],
        [
          'price insert',
          (i) =>
            i.insert(priceListPrices).values({
              organizationId: w.org.id,
              projectId: w.vg.id,
              priceListId: w.approved.id,
              unitId: w.unit.id,
              price: '1.00',
            }),
        ],
        [
          'charge delete',
          (i) => i.delete(priceListCharges).where(eq(priceListCharges.priceListId, w.approved.id)),
        ],
      ]
      for (const [what, write] of frozen) {
        expect(hit(await refusedBy(tx, write), 'price_lists_approved_frozen'), what).toBe(true)
      }
      await tx
        .update(priceListPrices)
        .set({ price: '93000000.00' })
        .where(eq(priceListPrices.priceListId, w.draft.id))
    }))

  it('approves only through the engine, and only moves the date forward', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const born = await refusedBy(tx, (i) =>
        i.insert(priceLists).values({
          organizationId: w.org.id,
          projectId: w.pv.id,
          name: 'Sneaky prices',
          effectiveFrom: TODAY,
          status: 'approved',
          approvalBasis: 'no_rule',
          approvedAt: new Date(),
          createdByUserId: w.org.owner.id,
        }),
      )
      expect(hit(born, 'price_lists_approved_by_engine')).toBe(true)
      // No rule covers it, so a no-rule approval passes the engine check, but not a date moved back.
      const back = await refusedBy(tx, (i) =>
        i.execute(sql`update price_lists set status = 'approved', approval_basis = 'no_rule',
          approved_at = now(), effective_from = '2098-12-31' where id = ${w.draft.id}`),
      )
      expect(hit(back, 'price_lists_approved_frozen')).toBe(true)
      const rule = await refusedBy(tx, (i) =>
        i.execute(sql`update price_lists set status = 'approved', approval_basis = 'rule',
          approval_request_id = null, approved_at = now() where id = ${w.draft.id}`),
      )
      expect(rule).toBeInstanceOf(Error)
    }))

  it('never deletes a unit, and keeps every row’s organization, project and list', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect(
        hit(
          await refusedBy(tx, (i) => i.delete(units).where(eq(units.id, w.unit.id))),
          'units_never_deleted',
        ),
      ).toBe(true)
      const other = await createProject(tx, w.org, { name: 'Elsewhere' })
      const moves: [string, (inner: DbOrTx) => Promise<unknown>][] = [
        [
          'unit project',
          (i) => i.update(units).set({ projectId: other.id }).where(eq(units.id, w.unit.id)),
        ],
        [
          'type project',
          (i) =>
            i.update(unitTypes).set({ projectId: other.id }).where(eq(unitTypes.id, w.type.id)),
        ],
        [
          'list author',
          (i) =>
            i
              .update(priceLists)
              .set({ createdByUserId: w.grace.user.id })
              .where(eq(priceLists.id, w.draft.id)),
        ],
        [
          'price type',
          (i) =>
            i
              .update(priceListPrices)
              .set({ unitTypeId: null, unitId: w.unit.id })
              .where(eq(priceListPrices.priceListId, w.draft.id)),
        ],
      ]
      for (const [what, write] of moves) {
        const error = await refusedBy(tx, write)
        // A move across projects may hit the composite key first; either way it's refused.
        expect(error, what).toBeInstanceOf(Error)
      }
      const author = await refusedBy(tx, moves[2]?.[1] ?? (() => Promise.resolve()))
      expect(hit(author, 'sales_fixed')).toBe(true)
    }))

  it('refuses TRUNCATE on all six tables', () =>
    withRollback(async (tx) => {
      await createOrganization(tx)
      const guarded = await truncateGuardedTables(tx)
      for (const table of [
        'unit_types',
        'units',
        'price_lists',
        'price_list_prices',
        'price_list_charges',
        'sales_settings',
      ]) {
        expect(guarded, table).toContain(table)
      }
    }))
})
