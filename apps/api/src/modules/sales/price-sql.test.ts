import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { addDays, currentList, lagosTodayIso } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { units } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createOrganization,
  createPriceList,
  createProject,
  createUnits,
  createUnitType,
} from '@/test/factories'
import { currentListIdSql, listPriceColumns } from './price-sql'

// Decision 0040: the current list is worked out in SQL (price-sql.ts) and in TS (shared
// currentList). They must agree on every day, Lagos midnight included.

const BASE = '2026-11-01'

describe('the current list: SQL and TS agree', () => {
  it('picks the same list on every day around the lists’ dates, drafts and other projects ignored', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const project = await createProject(tx, org)
      const other = await createProject(tx, org, { name: 'Parkview Residences' })
      const dates = [BASE, addDays(BASE, 10), addDays(BASE, 11), addDays(BASE, 40)]
      const lists = []
      for (const [i, effectiveFrom] of dates.entries()) {
        lists.push(
          await createPriceList(tx, org, project, {
            name: `Phase ${i + 1} prices`,
            status: 'approved',
            effectiveFrom,
          }),
        )
      }
      lists.push(
        await createPriceList(tx, org, project, { name: 'Draft', effectiveFrom: addDays(BASE, 5) }),
      )
      // Another project's list, dated in between: never this project's current list.
      await createPriceList(tx, org, other, { status: 'approved', effectiveFrom: addDays(BASE, 3) })
      for (let d = -2; d <= 45; d++) {
        const today = addDays(BASE, d)
        const { rows } = await tx.execute<{ id: string | null }>(
          sql`select ${currentListIdSql(today, sql`${org.id}::uuid`, sql`${project.id}::uuid`)} as id`,
        )
        expect({ today, id: rows[0]?.id ?? null }).toEqual({
          today,
          id: currentList(lists, today)?.id ?? null,
        })
      }
    }))

  it('turns over at Lagos midnight: 23:30 UTC is already the next day', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const project = await createProject(tx, org)
      const evening = new Date('2026-11-30T22:30:00Z')
      const lateNight = new Date('2026-11-30T23:30:00Z')
      expect(lagosTodayIso(evening)).toBe('2026-11-30')
      expect(lagosTodayIso(lateNight)).toBe('2026-12-01')
      const now = await createPriceList(tx, org, project, {
        status: 'approved',
        effectiveFrom: '2026-11-01',
      })
      const next = await createPriceList(tx, org, project, {
        name: 'Phase 3 prices',
        status: 'approved',
        effectiveFrom: '2026-12-01',
      })
      const at = async (instant: Date) => {
        const today = lagosTodayIso(instant)
        const { rows } = await tx.execute<{ id: string }>(
          sql`select ${currentListIdSql(today, sql`${org.id}::uuid`, sql`${project.id}::uuid`)} as id`,
        )
        return { sql: rows[0]?.id, ts: currentList([now, next], today)?.id }
      }
      expect(await at(evening)).toEqual({ sql: now.id, ts: now.id })
      expect(await at(lateNight)).toEqual({ sql: next.id, ts: next.id })
    }))

  it('reads each unit’s own project and organization in a single-table select', () =>
    withRollback(async (tx) => {
      // Drizzle leaves a single-table select unqualified; the fragment must still correlate.
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const project = await createProject(tx, mine)
      const theirProject = await createProject(tx, theirs)
      const type = await createUnitType(tx, mine, project)
      const theirType = await createUnitType(tx, theirs, theirProject)
      const {
        units: [unit],
      } = await createUnits(tx, mine, project, { type })
      await createPriceList(tx, theirs, theirProject, {
        status: 'approved',
        effectiveFrom: BASE,
        prices: [{ typeId: theirType.id, price: '1.00' }],
      })
      const [row] = await tx
        .select(listPriceColumns(addDays(BASE, 1)))
        .from(units)
        .where(eq(units.id, unit?.id ?? ''))
      expect(row).toEqual({ listPrice: null, priceSource: null })
    }))

  it('is the only place SQL picks a current list (decision 0040)', () => {
    const dir = import.meta.dirname
    const fragment = /effective_from <= /
    for (const file of ['units-read.ts', 'sales-home.service.ts', 'project-units.ts']) {
      expect(readFileSync(join(dir, file), 'utf8'), file).not.toMatch(fragment)
    }
  })
})
