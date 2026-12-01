import { addDays, lagosTodayIso, plannedPercent, projectPercent } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createBoqItem, createEntity, createOrganization, createProject } from '@/test/factories'
import { plannedPercentSql, projectBudgetSql } from './project-progress-sql'
import { phasesOf } from './project-read'

// Decision 0034: phaseWeights() and the SQL weightOf() change together. This checks planned %
// and the stored project % on projects with and without a BoQ, for a fixed day (never the
// clock's Lagos hour).

const today = '2026-11-30'

type Case = {
  start: number
  end: number
  percents: number[]
  /** [phase index, quantity, rate] items. */
  items: [number, string, string][]
}

const PHASES = [
  'site_prep',
  'substructure',
  'superstructure',
  'roofing',
  'mep',
  'handover',
] as const

const CASES: Case[] = [
  { start: 300, end: 240, percents: [100, 100, 75, 20, 10], items: [] },
  {
    start: 300,
    end: 240,
    percents: [100, 100, 75, 20, 10],
    items: [
      [0, '1', '155000000'],
      [2, '18400', '8600'],
      [2, '1', '771760000'],
      [4, '12.5', '1234567.89'],
    ],
  },
  {
    start: 486,
    end: 113,
    percents: [100, 100, 100, 100, 100, 40],
    items: [[5, '1', '93000000']],
  },
  { start: 63, end: 437, percents: [100, 50], items: [[1, '0.333', '1000000.01']] },
  { start: -30, end: 700, percents: [], items: [[3, '40', '1050000']] },
  // A rate-only item: the BoQ total stays 0, so the defaults still weigh.
  { start: 100, end: 100, percents: [100, 100, 40], items: [[2, '10', '0']] },
]

describe('progress SQL parity with budgets', () => {
  it('works out planned % in SQL and stores the project % exactly as the shared rules do', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const entity = await createEntity(tx, org)
      for (const [i, c] of CASES.entries()) {
        const p = await createProject(tx, org, {
          entityId: entity.id,
          name: `Case ${i}`,
          plannedStartOn: addDays(today, -c.start),
          plannedHandoverOn: addDays(today, c.end),
          phases: PHASES.map((phase, j) => ({ phase, percentComplete: c.percents[j] ?? 0 })),
        })
        for (const [j, quantity, rate] of c.items) {
          await createBoqItem(tx, org, p, { phase: PHASES[j], quantity, rate })
        }
        const [row] = await tx
          .select({
            planned: plannedPercentSql(today),
            budget: projectBudgetSql,
            stored: projects.progressPercent,
          })
          .from(projects)
          .where(and(eq(projects.organizationId, org.id), eq(projects.id, p.id)))
        const phases = (await phasesOf(tx, org.id, [p.id])).get(p.id) ?? []
        expect({ i, planned: row?.planned }).toEqual({ i, planned: plannedPercent(phases, today) })
        expect({ i, stored: row?.stored }).toEqual({ i, stored: projectPercent(phases) })
        expect(row?.budget).toMatch(/^\d+\.\d{2}$/)
      }
    }))

  it('runs the same weights on the Lagos day the app uses', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const p = await createProject(tx, org, { status: 'in_construction' })
      await createBoqItem(tx, org, p)
      const day = lagosTodayIso()
      const [row] = await tx
        .select({ planned: plannedPercentSql(day) })
        .from(projects)
        .where(eq(projects.id, p.id))
      const phases = (await phasesOf(tx, org.id, [p.id])).get(p.id) ?? []
      expect(row?.planned).toBe(plannedPercent(phases, day))
    }))
})
