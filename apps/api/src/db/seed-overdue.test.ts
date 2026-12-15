import { lagosTodayIso } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { ensureStarterTemplates } from '@/modules/payments/plans.service'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import type { DbOrTx } from './client'
import { paymentSettings } from './schema'
import { seedAllocations } from './seed-allocations'
import { seedBranding } from './seed-branding'
import { seedBuyers } from './seed-buyers'
import { seedLand } from './seed-land'
import { seedOverdue } from './seed-overdue'
import { TUNDE_OVERDUE } from './seed-overdue-data'
import { seedProjects } from './seed-projects'
import { seedReceipts } from './seed-receipts'
import { seedSales } from './seed-sales'
import { seedSubscriptions } from './seed-subscriptions'

// The golden thread's overdue chase (Sales slice 7 plan §7): Overdue buyers reads "₦12,600,000
// overdue · 1 buyer" with Tunde Bakare 61–90 days behind, and Home "Tunde Bakare promised to pay
// today", from Grace's call, after her reminder. Once only.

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
  const people = { organizationId: org.id, aisha: aisha.user, grace: grace.user, storage }
  await seedAllocations(tx, people)
  return { org, grace, storage }
}

describe('seedOverdue', { timeout: 240_000 }, () => {
  it('logs Grace’s call to Tunde Bakare, who promised to pay today, once', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const input = { organizationId: w.org.id, grace: w.grace.user, storage: w.storage }
      expect(await seedOverdue(tx, input)).toEqual({ calls: 1, reminders: 1 })
      expect(await seedOverdue(tx, input)).toEqual({ calls: 0, reminders: 0 })

      const { client } = clientAs(tx, w.grace.user)
      const list = await client.sales.overdue.list({})
      expect(list.totals).toMatchObject({ amountNgnApprox: TUNDE_OVERDUE, buyers: 1, sales: 1 })
      const today = lagosTodayIso()
      expect(list.items[0]).toMatchObject({
        buyer: { name: 'Tunde Bakare' },
        unit: { number: 'C-09' },
        amount: TUNDE_OVERDUE,
        rows: 3,
        bucket: '61-90',
        promiseOn: today,
        lastContact: { kind: 'call', outcome: 'promised_to_pay' },
      })
      // Grace's reminder came first, then the call: both are on the sale's card.
      const history = await client.sales.calls.history({
        subscriptionId: list.items[0]?.subscriptionId ?? '',
      })
      expect(history.items.map((i) => i.kind)).toEqual(['call', 'reminder'])
      expect(history.items[1]).toMatchObject({ reminderKind: 'manual', status: 'sent' })
      // Automatic reminders stay off, as for a new customer.
      expect(
        await tx.select().from(paymentSettings).where(eq(paymentSettings.organizationId, w.org.id)),
      ).toEqual([])
      const home = await client.sales.home({})
      expect(home.overdue).toEqual(list.totals)
      expect(home.queue.promises).toEqual([
        expect.objectContaining({
          buyerName: 'Tunde Bakare',
          unitNumber: 'C-09',
          amount: TUNDE_OVERDUE,
        }),
      ])
    }))
})
