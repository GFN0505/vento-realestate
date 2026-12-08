import { STARTER_TEMPLATES } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { paymentPlanTemplates } from '@/db/schema'

// The starter plans (spec, question 3). Apart from plans.service.ts so the reads can call it too:
// an organization created while 0053 was being deployed (after its data insert ran, before the
// new sign-up code served it) gets them on its first read instead.

/** Every template write takes this first: the live count, names and default can't race. */
export async function lockTemplates(tx: DbOrTx, organizationId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`plan-templates:${organizationId}`}::text, 0))`,
  )
}

async function hasAny(db: DbOrTx, organizationId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: paymentPlanTemplates.id })
    .from(paymentPlanTemplates)
    .where(eq(paymentPlanTemplates.organizationId, organizationId))
    .limit(1)
  return row !== undefined
}

/**
 * The four starter plans (spec, question 3), for an organization that has no template yet: at
 * sign-up (beside the default approval rules) and in the seed. Idempotent; made by System. The
 * same values as migration 0053's insert for organizations that existed before it.
 */
export async function ensureStarterTemplates(tx: DbOrTx, organizationId: string): Promise<number> {
  await lockTemplates(tx, organizationId)
  if (await hasAny(tx, organizationId)) return 0
  await tx.insert(paymentPlanTemplates).values(
    STARTER_TEMPLATES.map((s) => ({
      organizationId,
      name: s.name,
      depositMinPercent: s.depositMinPercent,
      maxMonths: s.maxMonths,
      priceChangePercent: '0.00',
      allProjects: true,
      isDefault: s.isDefault,
      createdByUserId: null,
    })),
  )
  return STARTER_TEMPLATES.length
}

/**
 * Before a read: the starter plans for an organization that has never had a template. One cheap
 * look when it has some; otherwise a short transaction under the same lock, so two first reads
 * add them once.
 */
export async function ensureStartersOnRead(db: DbOrTx, organizationId: string): Promise<void> {
  if (await hasAny(db, organizationId)) return
  await db.transaction((tx) => ensureStarterTemplates(tx, organizationId))
}
