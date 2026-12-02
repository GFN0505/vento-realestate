import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import { loadRules } from '@/approvals/rules'
import type { DbOrTx } from '@/db/client'
import { auditEvents, budgetBaselines, projectPhases, projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createBoqItem, createEntity, createOrganization, createProject } from '@/test/factories'

// Migration 0039's idempotent statements (plan §4 PR 1), run on the state they were written for:
// a project whose original budget was kept before 0038 (originals and who-and-when on the
// project, no version, no pointer), and an organization without the default rule. Every test
// database runs 0000–0039 in one transaction (global-setup), so the new enum value's use is
// checked on every run too.

const file = resolve(import.meta.dirname, '../../../drizzle/0039_budget_controls_guards.sql')
const statements = readFileSync(file, 'utf8')
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.includes('-- Idempotent'))

async function run(tx: DbOrTx) {
  for (const statement of statements) await tx.execute(sql.raw(statement))
}

/** As before 0038: the phases' originals and the project's who-and-when, nothing else. */
async function keptBefore0038(tx: DbOrTx, trigger?: 'construction_started') {
  const org = await createOrganization(tx)
  const entity = await createEntity(tx, org)
  const project = await createProject(tx, org, { entityId: entity.id, status: 'in_construction' })
  await createBoqItem(tx, org, project, { quantity: '100', rate: '8600' })
  await createBoqItem(tx, org, project, { phase: 'roofing', quantity: '10', rate: '50000' })
  await tx
    .update(projectPhases)
    .set({ originalBudget: sql`${projectPhases.budget}` })
    .where(eq(projectPhases.projectId, project.id))
  const keptAt = new Date('2026-11-03T09:00:00Z')
  await tx
    .update(projects)
    .set({ budgetBaselinedAt: keptAt, budgetBaselinedByUserId: org.owner.id })
    .where(eq(projects.id, project.id))
  if (trigger) {
    await tx.insert(auditEvents).values({
      organizationId: org.id,
      actorUserId: org.owner.id,
      actorName: 'Olumide Bankole',
      action: 'projects.budget.baselined',
      targetType: 'project',
      targetId: project.id,
      metadata: { trigger, originalTotal: '1360000.00' },
    })
  }
  return { org, project, keptAt }
}

const versionsOf = (tx: DbOrTx, projectId: string) =>
  tx.select().from(budgetBaselines).where(eq(budgetBaselines.projectId, projectId))

describe('migration 0039 at deploy', () => {
  it('writes version 1 from the kept originals, its trigger from the audit, and points at it', () =>
    withRollback(async (tx) => {
      const { org, project, keptAt } = await keptBefore0038(tx, 'construction_started')
      await run(tx)
      const [v1] = await versionsOf(tx, project.id)
      expect(v1).toMatchObject({
        version: 1,
        trigger: 'construction_started',
        total: '1360000.00',
        reason: null,
        keptByUserId: org.owner.id,
        createdAt: keptAt,
      })
      expect(v1?.phases.find((p) => p.phase === 'roofing')).toEqual({
        phaseId: project.phaseOf('roofing').id,
        phase: 'roofing',
        budget: '500000.00',
      })
      expect(v1?.phases.find((p) => p.phase === 'handover')?.budget).toBe('0.00')
      const [row] = await tx.select().from(projects).where(eq(projects.id, project.id))
      expect(row?.budgetBaselineId).toBe(v1?.id)
    }))

  it('says kept by a person when the audit can’t tell, and changes nothing when run again', () =>
    withRollback(async (tx) => {
      const { project } = await keptBefore0038(tx)
      await run(tx)
      await run(tx)
      const versions = await versionsOf(tx, project.id)
      expect(versions.map((v) => [v.version, v.trigger])).toEqual([[1, 'kept_by_person']])
    }))

  it('writes the default rule once per organization, by System (security L1)', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await run(tx)
      await run(tx)
      const rules = await loadRules(tx, org.id, 'projects.boq.change')
      expect(rules.map((r) => [r.minAmount, r.steps.map((s) => s.map((x) => x.name))])).toEqual([
        [null, [['Owner', 'Admin']]],
      ])
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            sql`${auditEvents.metadata}->>'migration' = '0039_budget_controls_guards'`,
          ),
        )
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({
        action: 'approval_rule.created',
        actorUserId: null,
        actorName: SYSTEM_ACTOR.name,
        targetLabel: 'Change the BoQ after the original budget is kept',
        after: {
          action: 'Change the BoQ after the original budget is kept',
          when: 'Any amount',
          approvedBy: 'Owner or Admin',
          companies: 'All companies',
        },
        metadata: { actionKey: 'projects.boq.change', version: 1 },
      })
    }))
})
