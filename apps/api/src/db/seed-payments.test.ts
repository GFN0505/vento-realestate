import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { paymentPlanTemplates } from './schema'
import { seedPaymentPlans } from './seed-payments'

// The payments seed, slice 1 (plan §9): the starter plans for each seeded organization, once,
// with no price change, so the golden thread's prices hold.

describe('seedPaymentPlans', () => {
  it('adds the four starter plans to each organization once', () =>
    withRollback(async (tx) => {
      const vento = await createOrganization(tx)
      const lekki = await createOrganization(tx, { name: 'Lekki Partners Ltd' })
      expect(await seedPaymentPlans(tx, [vento.id, lekki.id])).toEqual({ templates: 8 })
      expect(await seedPaymentPlans(tx, [vento.id, lekki.id])).toEqual({ templates: 0 })
      const rows = await tx
        .select()
        .from(paymentPlanTemplates)
        .where(eq(paymentPlanTemplates.organizationId, vento.id))
      expect(rows.filter((r) => r.isDefault).map((r) => r.name)).toEqual(['12 months'])
      expect(rows.every((r) => r.priceChangePercent === '0.00')).toBe(true)
    }))
})
