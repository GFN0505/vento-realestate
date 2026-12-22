import { listBuyersInput } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { listBuyers } from '@/modules/sales/buyers-read'
import { kycDetail } from '@/modules/sales/kyc-read'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization, createVendor } from '@/test/factories'
import { buyerKycReviews } from './schema'
import { seedBuyers } from './seed-buyers'
import { BUYER_SEEDS } from './seed-buyers-data'

// The golden thread's buyers (Sales plan §9, slice 7's two): nine buyers through the services, five
// verified by Ngozi, Ifeoma waiting for her, Bola and Yusuf not collected, Ebube Holdings flagged; no seeded ID number
// anywhere in the audit trail.

describe('seedBuyers', { timeout: 60_000 }, () => {
  it('adds nine buyers with their KYC once, through the services', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const grace = await createMember(tx, org, { role: 'sales', name: 'Grace Umeh' })
      const ngozi = await createMember(tx, org, { role: 'land_legal', name: 'Ngozi Adeyemi' })
      // BUA's seeded phone is the e2e duplicate demo; no buyer takes it.
      await createVendor(tx, org, { phone: '0803 000 4101' })
      const storage = createMemoryStorage()
      const input = { organizationId: org.id, grace: grace.user, ngozi: ngozi.user, storage }
      expect(await seedBuyers(tx, input)).toEqual({ buyers: 9 })
      expect(await seedBuyers(tx, input)).toEqual({ buyers: 0 })
      const ctx = await contextFor(tx, grace.user, org, storage)
      const list = await listBuyers(ctx, listBuyersInput.parse({}))
      expect(list.counts).toEqual({ notCollected: 2, pending: 1, verified: 5, flagged: 1 })
      const status = Object.fromEntries(list.items.map((b) => [b.name, b.kyc?.status]))
      expect(status).toEqual({
        'Adaeze Okonkwo': 'verified',
        'Bola Ade': 'not_collected',
        'Chidi Eze': 'verified',
        'Ebube Holdings Ltd': 'flagged',
        'Femi Adebayo': 'verified',
        'Ifeoma Nnaji': 'pending',
        'Kelechi Nwosu': 'verified',
        'Tunde Bakare': 'verified',
        'Yusuf Bello': 'not_collected',
      })
      const pending = await listBuyers(ctx, listBuyersInput.parse({ kyc: 'pending' }))
      expect(pending.items.map((b) => b.name)).toEqual(['Ifeoma Nnaji'])
      const chidi = list.items.find((b) => b.name === 'Chidi Eze')
      expect(chidi).toMatchObject({ segment: 'diaspora_uk', country: 'GB' })
      const card = await kycDetail(tx, ctx, chidi?.id ?? '')
      expect(card).toMatchObject({
        idMasked: '•••••4921',
        decision: { outcome: 'verified', by: { name: 'Ngozi Adeyemi' } },
      })
      expect(
        await tx.select().from(buyerKycReviews).where(eq(buyerKycReviews.organizationId, org.id)),
      ).toHaveLength(6)
      const audit = await tx.execute<{ row: string }>(
        sql`select row_to_json(a)::text as row from audit_events a where organization_id = ${org.id}`,
      )
      for (const spec of BUYER_SEEDS) {
        if (!spec.kyc) continue
        for (const r of audit.rows) expect(r.row).not.toContain(spec.kyc.idNumber)
      }
    }))
})
