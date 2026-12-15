import { lagosTodayIso } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { ensureStarterTemplates } from '@/modules/payments/plans.service'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import type { DbOrTx } from './client'
import { salesDocuments, subscriptions, unitAllocations, units } from './schema'
import { seedAllocations } from './seed-allocations'
import { seedBranding } from './seed-branding'
import { seedBuyers } from './seed-buyers'
import { seedLand } from './seed-land'
import { seedProjects } from './seed-projects'
import { seedReceipts } from './seed-receipts'
import { seedSales } from './seed-sales'
import { seedSubscriptions } from './seed-subscriptions'

// The golden thread's allocations (Sales slice 6 plan §7): Adaeze at 52% and ready, Chidi at
// 65% cleared with AL-0001 and B-02 allocated, Kelechi held back by his held cash and Tunde
// Bakare by his overdue instalments. Once only.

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
  // As seed.ts: Tunde Ola stays a viewer (owner's decision 12), Aisha records.
  await createMember(tx, org, { role: 'viewer', name: 'Tunde Ola' })
  await seedDefaultRules(tx, org.id, org.ownerMemberId)
  const storage = createMemoryStorage()
  await seedLand(tx, {
    organizationId: org.id,
    companies,
    officer: ngozi.user,
    approvers: { finance: aisha.user, owner: org.owner },
    storage,
  })
  await seedProjects(tx, { organizationId: org.id, companies, manager: kunle.user, storage })
  await seedSales(tx, { organizationId: org.id, grace: grace.user, aisha: aisha.user, storage })
  await seedBuyers(tx, { organizationId: org.id, grace: grace.user, ngozi: ngozi.user, storage })
  await ensureStarterTemplates(tx, org.id)
  await seedBranding(tx, { organizationId: org.id, owner: org.owner, grace: grace.user, storage })
  await seedSubscriptions(tx, { organizationId: org.id, grace: grace.user, storage })
  await seedReceipts(tx, { organizationId: org.id, aisha: aisha.user, grace: grace.user, storage })
  return { org, aisha, grace, ngozi, storage }
}

describe('seedAllocations', { timeout: 240_000 }, () => {
  it('makes Adaeze ready, allocates Chidi with AL-0001, once; Kelechi and Tunde keep their reasons', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const input = {
        organizationId: w.org.id,
        aisha: w.aisha.user,
        grace: w.grace.user,
        storage: w.storage,
      }
      expect(await seedAllocations(tx, input)).toEqual({
        receipts: 2,
        allocations: 1,
        contracts: 1,
      })
      expect(await seedAllocations(tx, input)).toEqual({
        receipts: 0,
        allocations: 0,
        contracts: 0,
      })

      const sales = await tx
        .select({ id: subscriptions.id, unit: units.number, unitStatus: units.status })
        .from(subscriptions)
        .innerJoin(units, eq(units.id, subscriptions.unitId))
        .where(eq(subscriptions.organizationId, w.org.id))
      const by = (unit: string) => {
        const s = sales.find((x) => x.unit === unit)
        if (!s) throw new Error(`no sale on ${unit}`)
        return s
      }
      const { client } = clientAs(tx, w.grace.user)
      const detail = (unit: string) => client.sales.subscriptions.get({ id: by(unit).id })

      expect((await detail('A-14')).allocation).toMatchObject({
        state: 'ready',
        clearedPercentPaid: 52,
      })
      const chidi = await detail('B-02')
      expect(chidi.allocation).toMatchObject({
        state: 'allocated',
        source: 'letter',
        allocatedByName: 'Grace Umeh',
        allocatedOn: lagosTodayIso(),
        allocatedAtPercent: 65,
        clearedPercentPaid: 65,
      })
      expect(chidi.allocationLetters.map((l) => [l.number, l.version, l.status])).toEqual([
        ['AL-0001', 1, 'issued'],
      ])
      expect(by('B-02').unitStatus).toBe('allocated')
      expect(chidi).toMatchObject({
        contract: { current: { versionNo: 1, uploadedByName: 'Grace Umeh' }, versions: 1 },
        contractOnFile: 1,
      })
      const [v1] = await clientAs(tx, w.grace.user, {
        storage: w.storage,
      }).client.sales.contracts.list({
        subscriptionId: by('B-02').id,
      })
      expect(v1?.signedOn).toBe(chidi.subscribedOn)
      const [letter] = await tx
        .select({ snapshot: salesDocuments.snapshot })
        .from(salesDocuments)
        .where(
          and(
            eq(salesDocuments.organizationId, w.org.id),
            eq(salesDocuments.kind, 'allocation_letter'),
          ),
        )
      expect(letter?.snapshot).toMatchObject({
        number: 'AL-0001',
        money: { currency: 'GBP', percentPaid: 65 },
        terms: { isPlaceholder: false },
      })

      // Kelechi's held ₦6m isn't what keeps him back: even counted, he is under 50%, so the
      // reason is the % paid (the held-cash reason is for a sale only held cash keeps back).
      expect((await detail('C-04')).allocation).toMatchObject({
        reason: 'below_threshold',
        // Beside the payment plan's 38% (held cash counted), the cleared % says so.
        reasonText: '30% cleared · allocation from 50%',
        percentPaid: 38,
        clearedPercentPaid: 30,
      })
      expect((await detail('C-09')).allocation).toMatchObject({ reason: 'overdue' })
      const allocations = await tx
        .select({ id: unitAllocations.id })
        .from(unitAllocations)
        .where(eq(unitAllocations.organizationId, w.org.id))
      expect(allocations).toHaveLength(1)

      const home = await client.sales.home({})
      expect(home.queue.allocations.map((a) => [a.unitNumber, a.percentPaid])).toEqual([
        ['A-14', 52],
      ])
    }))
})
