import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { paymentPlanTemplateProjects, paymentPlanTemplates } from '@/db/schema'
import { type GuardName, isCheckViolation, isGuardViolation, isUniqueViolation } from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { createOrganization, createPlanTemplate, createProject } from '@/test/factories'

// Every trigger and check of 0052–0053 (plan §3): the service checks first, so these prove a raw
// write or a forgotten path still can't break the rules.

/** Runs `write` in a savepoint and returns what it threw, so the test's transaction lives on. */
async function refused(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx.transaction(async (inner) => write(inner)).catch((e: unknown) => e)
}

const hit = (error: unknown, guard: GuardName) => isGuardViolation(error, guard)

describe('0053 payment plan guards', () => {
  it('never moves a template to another organization or re-attributes it', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const other = await createOrganization(tx)
      const t = await createPlanTemplate(tx, org)
      const set = (values: Partial<typeof paymentPlanTemplates.$inferInsert>) =>
        refused(tx, (inner) =>
          inner.update(paymentPlanTemplates).set(values).where(eq(paymentPlanTemplates.id, t.id)),
        )
      expect(hit(await set({ organizationId: other.id }), 'payment_plan_templates_fixed')).toBe(
        true,
      )
      expect(
        hit(await set({ createdByUserId: other.owner.id }), 'payment_plan_templates_fixed'),
      ).toBe(true)
      expect(hit(await set({ createdAt: new Date(0) }), 'payment_plan_templates_fixed')).toBe(true)
      // Values a person edits still change.
      await tx
        .update(paymentPlanTemplates)
        .set({ name: 'Renamed', version: 2 })
        .where(eq(paymentPlanTemplates.id, t.id))
    }))

  it('replaces a template’s project rows, never changes them', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const a = await createProject(tx, org)
      const b = await createProject(tx, org, { name: 'Lekki Pearl' })
      const t = await createPlanTemplate(tx, org, { projectIds: [a.id] })
      const error = await refused(tx, (inner) =>
        inner
          .update(paymentPlanTemplateProjects)
          .set({ projectId: b.id })
          .where(eq(paymentPlanTemplateProjects.templateId, t.id)),
      )
      expect(hit(error, 'payment_plan_template_projects_fixed')).toBe(true)
    }))

  it('refuses a project of another organization on a template', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const foreign = await createProject(tx, await createOrganization(tx))
      const t = await createPlanTemplate(tx, org)
      const error = await refused(tx, (inner) =>
        inner
          .insert(paymentPlanTemplateProjects)
          .values({ organizationId: org.id, templateId: t.id, projectId: foreign.id }),
      )
      expect((error as { cause?: { code?: string } }).cause?.code).toBe('23503')
    }))

  it('keeps one live default, and no retired default', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await createPlanTemplate(tx, org, { isDefault: true })
      const second = await refused(tx, (inner) =>
        createPlanTemplate(inner, org, { name: 'Second default', isDefault: true }),
      )
      expect(isUniqueViolation(second, 'payment_plan_templates_one_default')).toBe(true)
      const retired = await refused(tx, (inner) =>
        createPlanTemplate(inner, org, { name: 'Old', isDefault: true, retired: true }),
      )
      expect(isCheckViolation(retired, 'payment_plan_templates_default_live')).toBe(true)
    }))

  it('checks the template’s values in the database too', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const bad = async (values: Parameters<typeof createPlanTemplate>[2], check: string) =>
        expect(
          isCheckViolation(
            await refused(tx, (inner) => createPlanTemplate(inner, org, values)),
            check,
          ),
          check,
        ).toBe(true)
      await bad({ maxMonths: 0, depositMinPercent: '30.00' }, 'payment_plan_templates_outright')
      await bad({ depositMinPercent: '0.50' }, 'payment_plan_templates_deposit_range')
      await bad({ maxMonths: 121 }, 'payment_plan_templates_months_range')
      await bad({ priceChangePercent: '30.01' }, 'payment_plan_templates_price_change_range')
      await bad({ name: 'x' }, 'payment_plan_templates_name_length')
      expect(
        isUniqueViolation(
          await refused(tx, async (inner) => {
            await createPlanTemplate(inner, org, { name: 'Same' })
            await createPlanTemplate(inner, org, { name: 'SAME' })
          }),
          'payment_plan_templates_live_name_unique',
        ),
      ).toBe(true)
    }))

  it('refuses TRUNCATE on both tables', () =>
    withRollback(async (tx) => {
      const guarded = await truncateGuardedTables(tx)
      expect(guarded).toEqual(
        expect.arrayContaining(['payment_plan_templates', 'payment_plan_template_projects']),
      )
      const fn = await tx.execute<{ src: string }>(
        sql`select prosrc as src from pg_proc where proname = 'payments_no_truncate'`,
      )
      expect(fn.rows[0]?.src).toContain('payments_no_truncate')
    }))
})
