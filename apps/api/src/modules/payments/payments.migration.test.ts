import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { STARTER_TEMPLATES } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { paymentPlanTemplates } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createOrganization, createPlanTemplate } from '@/test/factories'
import { ensureStarterTemplates } from './plans.service'

// Migrations 0052 and 0053 (plan §3). The data statement runs here again on the state it was
// written for: organizations from before payments, with no template.

const drizzle = resolve(import.meta.dirname, '../../../drizzle')
const read = (name: string) => readFileSync(resolve(drizzle, name), 'utf8')

const idempotent = read('0053_payment_plans_guards.sql')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.includes('-- Idempotent'))

async function run(tx: DbOrTx) {
  for (const statement of idempotent) await tx.execute(sql.raw(statement))
}

const shape = (rows: (typeof paymentPlanTemplates.$inferSelect)[]) =>
  rows
    .map((r) => [r.name, r.depositMinPercent, r.maxMonths, r.priceChangePercent, r.isDefault])
    .sort()

describe('migrations 0052 and 0053', () => {
  it('only add: no drop, no change to an existing table', () => {
    for (const name of ['0052_payment_plans.sql', '0053_payment_plans_guards.sql']) {
      const text = read(name)
      expect(text, name).not.toMatch(/\bDROP\b/i)
      expect(text, name).not.toMatch(/ALTER TABLE "(?!payment_plan)/)
    }
  })

  it('gives an existing organization the starter plans once, the same as sign-up', () =>
    withRollback(async (tx) => {
      const migrated = await createOrganization(tx)
      const signedUp = await createOrganization(tx)
      const ours = await createOrganization(tx)
      await createPlanTemplate(tx, ours, { name: 'Our only plan', isDefault: true })
      expect(idempotent).toHaveLength(1)
      await run(tx)
      await run(tx)
      await ensureStarterTemplates(tx, signedUp.id)
      const of = (id: string) =>
        tx.select().from(paymentPlanTemplates).where(eq(paymentPlanTemplates.organizationId, id))
      const fromMigration = await of(migrated.id)
      expect(fromMigration).toHaveLength(STARTER_TEMPLATES.length)
      expect(shape(fromMigration)).toEqual(shape(await of(signedUp.id)))
      expect(shape(fromMigration)).toEqual(
        STARTER_TEMPLATES.map((s) => [
          s.name,
          s.depositMinPercent,
          s.maxMonths,
          '0.00',
          s.isDefault,
        ]).sort(),
      )
      expect(fromMigration.every((r) => r.createdByUserId === null && r.allProjects)).toBe(true)
      expect((await of(ours.id)).map((r) => r.name)).toEqual(['Our only plan'])
    }))
})
