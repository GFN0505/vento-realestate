import { BEHIND_POINTS, DEFAULT_PHASE_WEIGHTS, PROJECT_PHASES } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { qualified } from '@/db/qualified'
import { projects } from '@/db/schema'

const ORG = qualified(projects.organizationId)
const ID = qualified(projects.id)
const PROGRESS = qualified(projects.progressPercent)

// The SQL twins of the shared progress rules (packages/shared/src/projects/progress.ts), for the
// list's Behind chip, its counts and Home, correlated on `projects`. A parity test keeps them
// equal; slice 3 changes the weights here and in phaseWeights() together.

/** The phase's default weight, from the shared table (never retyped here). */
const weightOf = (column: SQL): SQL =>
  sql`(case ${column} ${sql.join(
    // Constants from the shared catalog, inlined so the planner sees literals.
    PROJECT_PHASES.map((p) => sql.raw(`when '${p}' then ${Number(DEFAULT_PHASE_WEIGHTS[p])}`)),
    sql` `,
  )} else 0 end)::numeric`

/**
 * Planned % by `today`, rounded to 0.01, as plannedPercent(): each phase's elapsed share of
 * (end − start + 1) days, clamped to 0..1, weighted; phases without dates count 0.
 */
export function plannedPercentSql(today: string): SQL<string> {
  const w = weightOf(sql`ph.phase`)
  return sql<string>`(select coalesce(round(
      sum(${w} * case when ph.planned_start_on is null then 0
        else least(greatest((${today}::date - ph.planned_start_on)::numeric
          / greatest(ph.planned_end_on - ph.planned_start_on + 1, 1), 0), 1) end)
      / nullif(sum(${w}), 0) * 100, 2), 0)::numeric(5, 2)
    from project_phases ph
    where ph.organization_id = ${ORG} and ph.project_id = ${ID})`
}

/** A milestone not done whose planned date is past, or whose forecast is after it. */
const lateCondition = (today: string): SQL =>
  sql`m.done_on is null and (m.planned_on < ${today}::date or m.forecast_on > m.planned_on)`

/** Any late milestone on the project. */
export function hasLateMilestoneSql(today: string): SQL<boolean> {
  return sql<boolean>`exists (select 1 from project_milestones m
    where m.organization_id = ${ORG} and m.project_id = ${ID} and ${lateCondition(today)})`
}

/** The most overdue milestone's days late (max(today, forecast) − planned), or null. */
export function daysBehindSql(today: string): SQL<number | null> {
  return sql<number | null>`(select max(greatest(${today}::date, m.forecast_on) - m.planned_on)
    from project_milestones m
    where m.organization_id = ${ORG} and m.project_id = ${ID} and ${lateCondition(today)})`
}

/** *Behind schedule*: a late milestone, or planned % − project % ≥ BEHIND_POINTS. */
export function behindSql(today: string): SQL<boolean> {
  return sql<boolean>`(${hasLateMilestoneSql(today)}
    or ${plannedPercentSql(today)} - ${PROGRESS} >= ${BEHIND_POINTS})`
}
