import { addDays, lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { landHome } from '@/modules/land/land-home.service'
import { listPriceLists } from '@/modules/sales/price-lists-read'
import { salesHome } from '@/modules/sales/sales-home.service'
import { unitGrid } from '@/modules/sales/units-read'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { contextFor, createEntity, createMember, createOrganization } from '@/test/factories'
import type { DbOrTx } from './client'
import { seedLand } from './seed-land'
import { seedProjects } from './seed-projects'
import { seedSales } from './seed-sales'

// The golden thread's units and prices (Sales plan §9): 60 units on Victoria Gardens Phase 2 with
// Phase 2 prices current and Phase 3 waiting for Aisha, 12 on Parkview, 12 on Lekki Pearl and 24
// blocked plots on Abuja Heights, all dated from the seed day.

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const company = async (name: string) => {
    const e = await createEntity(tx, org, { name })
    return { id: e.id, name: e.name }
  }
  const companies = {
    victoria: await company('Victoria Gardens Dev. Ltd'),
    parkview: await company('Parkview Residences SPV Ltd'),
    lekki: await company('Lekki Pearl Estates Ltd'),
  }
  const ngozi = await createMember(tx, org, { role: 'land_legal', name: 'Ngozi Adeyemi' })
  const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
  const kunle = await createMember(tx, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const grace = await createMember(tx, org, { role: 'sales', name: 'Grace Umeh' })
  await seedDefaultRules(tx, org.id, org.ownerMemberId)
  const storage = createMemoryStorage()
  await seedLand(tx, {
    organizationId: org.id,
    companies,
    officer: ngozi.user,
    approvers: { finance: aisha.user, owner: org.owner },
    storage,
  })
  const seeded = await seedProjects(tx, {
    organizationId: org.id,
    companies,
    manager: kunle.user,
    storage,
  })
  const id = (name: string) => seeded.find((p) => p.name === name)?.id ?? ''
  const input = { organizationId: org.id, grace: grace.user, aisha: aisha.user, storage }
  return { org, grace, ngozi, input, id, storage }
}

describe('seedSales', { timeout: 60_000 }, () => {
  it('adds 108 units and five price lists once, through the services', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect(await seedSales(tx, w.input)).toEqual({ units: 108, priceLists: 5 })
      expect(await seedSales(tx, w.input)).toEqual({ units: 0, priceLists: 0 })
      const grace = await contextFor(tx, w.grace.user, w.org, w.storage)
      const vg = await unitGrid(grace, {
        projectId: w.id('Victoria Gardens Phase 2'),
        page: 1,
        pageSize: 300,
      })
      expect(vg).toMatchObject({
        total: 60,
        counts: { available: 60, noPrice: 0, blocked: 0 },
        currentList: { name: 'Phase 2 prices', effectiveFrom: lagosTodayIso() },
      })
      expect(vg.items.find((u) => u.number === 'A-01')).toMatchObject({
        listPrice: '90000000.00',
        priceSource: 'unit',
      })
      expect(vg.items.find((u) => u.number === 'C-20')).toMatchObject({ listPrice: '98000000.00' })
      const lists = await listPriceLists(grace, {
        projectId: w.id('Victoria Gardens Phase 2'),
        page: 1,
        pageSize: 25,
      })
      expect(
        lists.items.map((l) => [l.name, l.status, l.phase, l.effectiveFrom, l.waiting?.waitingFor]),
      ).toEqual([
        ['Phase 3 prices', 'draft', null, addDays(lagosTodayIso(), 56), 'Aisha Bello'],
        ['Phase 2 prices', 'approved', 'current', lagosTodayIso(), undefined],
      ])
    }))

  it('blocks Abuja Heights’ 24 plots and shows the Home figures', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedSales(tx, w.input)
      const grace = await contextFor(tx, w.grace.user, w.org, w.storage)
      const abuja = await unitGrid(grace, {
        projectId: w.id('Abuja Heights'),
        page: 1,
        pageSize: 300,
      })
      expect(abuja).toMatchObject({
        total: 24,
        counts: { blocked: 24, available: 0 },
        block: { encumbranceType: 'caveat' },
      })
      const home = await salesHome(grace, {})
      // 60 + 12 + 12 sellable; Abuja Heights is blocked. 90m + 39 × 85m + 20 × 98m + 12 × 82.32m + 12 × 72m.
      expect(home.unitsAvailable).toMatchObject({ count: 84, value: '7216840000.00', unpriced: 0 })
      const ngozi = await contextFor(tx, w.ngozi.user, w.org, w.storage)
      const land = await landHome(ngozi, {})
      expect(land.encumbrances.unitsBlocked).toEqual({
        count: 24,
        value: '600000000.00',
        unpriced: 0,
      })
    }))
})
