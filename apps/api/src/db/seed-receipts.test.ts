import { lagosTodayIso } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { subscriptionMoney } from '@/modules/payments/money-read'
import { ensureStarterTemplates } from '@/modules/payments/plans.service'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import type { DbOrTx } from './client'
import { collectionAccounts, receiptReversals, receipts, subscriptions, units } from './schema'
import { seedBranding } from './seed-branding'
import { seedBuyers } from './seed-buyers'
import { seedLand } from './seed-land'
import { seedProjects } from './seed-projects'
import { seedReceipts } from './seed-receipts'
import { seedSales } from './seed-sales'
import { seedSubscriptions } from './seed-subscriptions'

// The golden thread's money (payments plan §9): four bank accounts, Adaeze and Chidi active on
// their deposits, Tunde Bakare 61–90 days behind with ₦12,600,000.00 overdue, Kelechi's ₦6m cash
// held for AML review, no reversal. Once only.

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
  return { org, aisha, grace, ngozi, storage }
}

describe('seedReceipts', { timeout: 180_000 }, () => {
  it('records the golden thread’s money, consistently, once', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const input = {
        organizationId: w.org.id,
        aisha: w.aisha.user,
        grace: w.grace.user,
        storage: w.storage,
      }
      // Tunde Bakare's deposit + 5 instalments, Adaeze, Chidi, Kelechi's deposit and cash.
      expect(await seedReceipts(tx, input)).toEqual({ accounts: 4, sales: 2, receipts: 10 })
      expect(await seedReceipts(tx, input)).toEqual({ accounts: 0, sales: 0, receipts: 0 })
      expect(
        await tx
          .select()
          .from(collectionAccounts)
          .where(eq(collectionAccounts.organizationId, w.org.id)),
      ).toHaveLength(4)

      const sales = await tx
        .select({ sub: subscriptions, unit: units.number })
        .from(subscriptions)
        .innerJoin(units, eq(units.id, subscriptions.unitId))
        .where(eq(subscriptions.organizationId, w.org.id))
      const by = (unit: string) => {
        const s = sales.find((x) => x.unit === unit)?.sub
        if (!s) throw new Error(`no sale on ${unit}`)
        return s
      }
      expect(['A-14', 'B-02', 'C-09', 'C-04'].map((u) => [u, by(u).status])).toEqual([
        ['A-14', 'active'],
        ['B-02', 'active'],
        ['C-09', 'active'],
        ['C-04', 'active'],
      ])
      const today = lagosTodayIso()
      const money = await subscriptionMoney(
        tx,
        w.org.id,
        ['A-14', 'B-02', 'C-09', 'C-04'].map(by),
        today,
      )
      expect(money.get(by('A-14').id)).toMatchObject({ received: '29750000.00', depositPaid: true })
      expect(money.get(by('B-02').id)).toMatchObject({ received: '12600.00', depositPaid: true })
      expect(money.get(by('C-09').id)).toMatchObject({
        received: '42600000.00',
        overdue: { amount: '12600000.00', days: 75, bucket: '61-90' },
      })
      // Held cash counts on the balance.
      expect(money.get(by('C-04').id)).toMatchObject({ received: '27600000.00' })

      const chidi = await tx
        .select()
        .from(receipts)
        .where(
          and(eq(receipts.organizationId, w.org.id), eq(receipts.subscriptionId, by('B-02').id)),
        )
      expect(chidi[0]).toMatchObject({
        amount: '12600.00',
        currency: 'GBP',
        fxRate: '1960.000000',
        fxRateSource: 'cbn_official',
        amountNgn: '24696000.00',
      })
      const held = await tx
        .select()
        .from(receipts)
        .where(and(eq(receipts.organizationId, w.org.id), eq(receipts.status, 'held')))
      expect(held.map((r) => [r.amount, r.method, r.recordedByUserId])).toEqual([
        ['6000000.00', 'cash', w.aisha.user.id],
      ])
      expect(
        await tx
          .select()
          .from(receiptReversals)
          .where(eq(receiptReversals.organizationId, w.org.id)),
      ).toEqual([])

      // The demo works with someone other than the recorder: Ngozi may clear the cash, and
      // Aisha's reversal request waits for the owner, who can approve it.
      const ngozi = clientAs(tx, w.ngozi.user, { storage: w.storage }).client
      const [cashRow] = (await ngozi.finance.heldCash.list({})).items
      expect(cashRow).toMatchObject({ amount: '6000000.00', reason: 'cash_limit', refusal: null })
      const asked = await clientAs(tx, w.aisha.user, {
        storage: w.storage,
      }).client.finance.receipts.reverse({
        id: held[0]?.id ?? '',
        reason: 'wrong_amount',
        note: 'Demo: checking who approves',
      })
      if (asked.status !== 'pending') throw new Error('expected the reversal to wait')
      await clientAs(tx, w.org.owner, { storage: w.storage }).client.approvals.decide({
        requestId: asked.requestId,
        decision: 'approve',
      })
      const [reversed] = await tx
        .select()
        .from(receipts)
        .where(eq(receipts.id, held[0]?.id ?? ''))
      expect(reversed?.status).toBe('reversed')
    }))
})
