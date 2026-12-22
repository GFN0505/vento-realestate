import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { ensureStarterTemplates } from '@/modules/payments/plans.service'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization } from '@/test/factories'
import type { DbOrTx } from './client'
import {
  approvalRequests,
  contacts,
  reservations,
  salesDocuments,
  subscriptions,
  units,
} from './schema'
import { seedBuyers } from './seed-buyers'
import { seedLand } from './seed-land'
import { seedProjects } from './seed-projects'
import { seedSales } from './seed-sales'
import { seedSubscriptions } from './seed-subscriptions'

// The golden thread's sales (slice 3 plan §10): Adaeze offered A-14 and Chidi B-02 in GBP, Bola's
// 7% waiting for the Owner with C-11 held, Ifeoma's hold on C-05 ending in 31 hours. Once only.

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
  await seedProjects(tx, { organizationId: org.id, companies, manager: kunle.user, storage })
  await seedSales(tx, { organizationId: org.id, grace: grace.user, aisha: aisha.user, storage })
  await seedBuyers(tx, { organizationId: org.id, grace: grace.user, ngozi: ngozi.user, storage })
  await ensureStarterTemplates(tx, org.id)
  return { org, grace, storage }
}

describe('seedSubscriptions', { timeout: 120_000 }, () => {
  it('offers, asks for a discount and holds, consistently, once', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const now = new Date()
      const input = { organizationId: w.org.id, grace: w.grace.user, storage: w.storage, now }
      expect(await seedSubscriptions(tx, input)).toEqual({ offered: 2, pending: 1, reserved: 1 })
      expect(await seedSubscriptions(tx, input)).toEqual({ offered: 0, pending: 0, reserved: 0 })

      const sales = await tx
        .select({
          buyer: contacts.name,
          unit: units.number,
          status: subscriptions.status,
          price: subscriptions.contractPrice,
          priceNgn: subscriptions.contractPriceNgn,
          currency: subscriptions.currency,
          rate: subscriptions.fxRate,
        })
        .from(subscriptions)
        .innerJoin(contacts, eq(contacts.id, subscriptions.contactId))
        .innerJoin(units, eq(units.id, subscriptions.unitId))
        .where(eq(subscriptions.organizationId, w.org.id))
        .orderBy(units.number)
      expect(sales).toEqual([
        {
          buyer: 'Adaeze Okonkwo',
          unit: 'A-14',
          status: 'offered',
          price: '85000000.00',
          priceNgn: '85000000.00',
          currency: 'NGN',
          rate: null,
        },
        {
          buyer: 'Chidi Eze',
          unit: 'B-02',
          status: 'offered',
          price: '42000.00',
          priceNgn: '82320000.00',
          currency: 'GBP',
          rate: expect.stringMatching(/^1960(\.0+)?$/),
        },
      ])
      const letters = await tx
        .select({ status: salesDocuments.status })
        .from(salesDocuments)
        .where(eq(salesDocuments.organizationId, w.org.id))
      expect(letters.map((l) => l.status)).toEqual(['issued', 'issued'])

      const [waiting] = await tx
        .select({ status: approvalRequests.status, actionKey: approvalRequests.actionKey })
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, w.org.id),
            eq(approvalRequests.actionKey, 'sales.discount.approve'),
          ),
        )
      expect(waiting?.status).toBe('pending')

      const holds = await tx
        .select({
          unit: units.number,
          buyer: contacts.name,
          until: reservations.heldUntil,
          forApproval: sql<boolean>`${reservations.approvalRequestId} is not null`,
        })
        .from(reservations)
        .innerJoin(contacts, eq(contacts.id, reservations.contactId))
        .innerJoin(units, eq(units.id, reservations.unitId))
        .where(and(eq(reservations.organizationId, w.org.id), eq(reservations.status, 'active')))
        .orderBy(units.number)
      expect(holds.map((h) => [h.unit, h.buyer, h.forApproval])).toEqual([
        ['C-05', 'Ifeoma Nnaji', false],
        ['C-11', 'Bola Ade', true],
      ])
      const ifeoma = holds[0]?.until.getTime() ?? 0
      expect(Math.round((ifeoma - now.getTime()) / 3_600_000)).toBe(31)

      // Unit statuses match the holds and sales (plan §12 *Consistency*).
      const { rows } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from units u
        where u.organization_id = ${w.org.id} and (
          (u.status = 'reserved') <> (
            exists (select 1 from reservations r where r.unit_id = u.id and r.status = 'active')
            or exists (select 1 from subscriptions s where s.unit_id = u.id and s.status = 'offered')))`)
      expect(rows[0]?.n).toBe(0)
    }))
})
