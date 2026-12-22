import { listPosInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { latestRates } from '@/modules/projects/materials-read'
import { phaseCosts } from '@/modules/projects/phase-costs'
import { listPos, poDetail } from '@/modules/projects/po-read'
import { vendorDetail } from '@/modules/projects/vendors-read'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { contextFor, createEntity, createMember, createOrganization } from '@/test/factories'
import type { DbOrTx } from './client'
import { contacts, materials, projectPhases, purchaseOrders } from './schema'
import { seedCosts } from './seed-costs'
import { seedLand } from './seed-land'
import { seedProcurement } from './seed-procurement'
import { seedProjects } from './seed-projects'
import { seedPurchasing } from './seed-purchasing'

// The golden thread's purchasing (plan §10): six history POs, MR-0012 and PO-0007 through Aisha
// and Olumide, on the seeded Victoria Gardens Phase 2. The run's clock is pinned to the evening
// in Lagos (2 Dec 2026 there), so nothing depends on when the test runs.
const EVENING = new Date('2026-12-02T20:00:00Z')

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
  const vg = seeded.find((p) => p.name === 'Victoria Gardens Phase 2')?.id ?? ''
  const halima = await createMember(tx, org, {
    role: 'project_manager',
    name: 'Halima Yusuf',
    projectIds: [vg],
  })
  await seedCosts(tx, {
    organizationId: org.id,
    kunle: kunle.user,
    owner: org.owner,
    storage,
    now: EVENING,
  })
  await seedProcurement(tx, { organizationId: org.id, kunle: kunle.user, storage, now: EVENING })
  const input = {
    organizationId: org.id,
    kunle: kunle.user,
    halima: halima.user,
    aisha: aisha.user,
    owner: org.owner,
    storage,
    now: EVENING,
  }
  return { org, kunle, halima, aisha, storage, input, vg }
}

describe('seedPurchasing', { timeout: 60_000 }, () => {
  it('raises PO-0007 from MR-0012 at ₦21,070,000, approved by Aisha then Olumide, once', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect(await seedPurchasing(tx, w.input)).toEqual({
        purchaseOrders: 7,
        requests: 1,
        receipts: 4,
      })
      expect(await seedPurchasing(tx, w.input)).toEqual({
        purchaseOrders: 0,
        requests: 0,
        receipts: 0,
      })
      const kunle = await contextFor(tx, w.kunle.user, w.org, w.storage)
      const list = await listPos(kunle, listPosInput.parse({ pageSize: 50 }))
      expect(list.items.map((p) => [p.reference, p.vendor.name, p.status])).toEqual([
        ['PO-0007', 'BUA Distributors Ltd', 'received'],
        ['PO-0006', 'Lagos Roofing Co.', 'cancelled'],
        ['PO-0005', 'African Steel Mills', 'approved'],
        ['PO-0004', 'Lekki Building Supplies', 'approved'],
        ['PO-0003', 'BUA Distributors Ltd', 'closed'],
        ['PO-0002', 'BUA Distributors Ltd', 'partially_received'],
        ['PO-0001', 'BUA Distributors Ltd', 'received'],
      ])
      const po7 = await poDetail(tx, kunle, list.items[0]?.id ?? '', '2026-12-02')
      expect(po7).toMatchObject({
        subtotal: '19600000.00',
        vat: { rate: '7.5000', amount: '1470000.00' },
        total: '21070000.00',
        request: { reference: 'MR-0012' },
        approvalBasis: 'rule',
        deliverTo: { siteContactName: 'Halima Yusuf' },
      })
      expect(po7.approvedBy.map((a) => a.name)).toEqual(['Aisha Bello', 'Olumide Bankole'])
      // GRN-0003 waited on Halima's phone; GRN-0004 is the other 800 bags, by Kunle.
      expect(
        po7.receipts.map((r) => [r.reference, r.recordedBy.name, r.queued, r.value]).reverse(),
      ).toEqual([
        ['GRN-0003', 'Halima Yusuf', true, '11760000.00'],
        ['GRN-0004', 'Kunle Ojo', false, '7840000.00'],
      ])
    }))

  it('commits the open POs in their phases, makes PO-0007’s rate the cement’s latest, and shows BUA’s scorecard', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedPurchasing(tx, w.input)
      const kunle = await contextFor(tx, w.kunle.user, w.org, w.storage)
      const costs = await phaseCosts(tx, kunle, [w.vg])
      const [sub] = await tx
        .select({ id: projectPhases.id })
        .from(projectPhases)
        .where(and(eq(projectPhases.projectId, w.vg), eq(projectPhases.phase, 'substructure')))
      // Received: PO-0001 ₦3,760,000 + 440 bags of PO-0002 ₦4,224,000 + PO-0007 ₦19,600,000.
      // Still expected: PO-0002's 10 rejected bags ₦96,000 + sand ₦3,500,000 + steel ₦5,000,000.
      // PO-0003 was closed and PO-0006 (roofing) cancelled; all before VAT.
      expect(costs.get(sub?.id ?? '')).toEqual({ committed: '8596000.00', actual: '27584000.00' })
      const [cement] = await tx
        .select({ id: materials.id })
        .from(materials)
        .where(and(eq(materials.organizationId, w.org.id), eq(materials.name, 'Cement 42.5R')))
      const latest = await latestRates(tx, w.org.id, [cement?.id ?? ''])
      expect(latest.get(cement?.id ?? '')).toMatchObject({ rate: '9800.00', source: 'po' })
      const [bua] = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(
          and(eq(contacts.organizationId, w.org.id), eq(contacts.name, 'BUA Distributors Ltd')),
        )
      const detail = await vendorDetail(tx, kunle, bua?.id ?? '', '2026-12-02')
      // PO-0001 (on time), PO-0002 (late, 10 torn bags) and PO-0007 have deliveries; PO-0003
      // closed with none. PO-0007 is due 5 Dec 2026 (three days after the pinned EVENING), but
      // its deliveries follow its real approval, which is never before 6 Dec 2026 (when this
      // test was written): both are late on any run, so 1 of 4 deliveries is on time.
      expect(detail.scorecard).toMatchObject({
        basedOn: 3,
        onTimePercent: '25.0',
        acceptedPercent: '99.6',
      })
      expect(detail.scorecard.priceVsLibraryPercent).not.toBeNull()
      expect(detail.recentPos).toHaveLength(4)
    }))

  it('shows Halima her project’s POs (all of them here) and never another project’s', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedPurchasing(tx, w.input)
      const halima = await contextFor(tx, w.halima.user, w.org, w.storage)
      const mine = await listPos(halima, listPosInput.parse({ pageSize: 50 }))
      expect(mine.total).toBe(7)
      const all = await tx
        .select({ projectId: purchaseOrders.projectId })
        .from(purchaseOrders)
        .where(eq(purchaseOrders.organizationId, w.org.id))
      expect(new Set(all.map((p) => p.projectId))).toEqual(new Set([w.vg]))
    }))
})
