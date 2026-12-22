import { ensureStarterTemplates } from '@/modules/payments/plans.service'
import type { DbOrTx } from './client'

// Payments seed, slice 1 (plan §9): the four starter payment plans, exactly as sign-up writes
// them, with no price changes so the golden thread's prices hold. Idempotent: an organization
// that has any template is left alone. Collection accounts and receipts come with slice 2.

export async function seedPaymentPlans(
  db: DbOrTx,
  organizationIds: readonly string[],
): Promise<{ templates: number }> {
  let templates = 0
  for (const organizationId of organizationIds) {
    templates += await db.transaction((tx) => ensureStarterTemplates(tx, organizationId))
  }
  return { templates }
}
