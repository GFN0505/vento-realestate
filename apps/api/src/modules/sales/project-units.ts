import type { UnitCounts } from '@vento/shared'
import { and, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { units } from '@/db/schema'
import { unitBlockedSql, unitCurrentListSql, unitPriceOnSql } from './price-sql'

// The seam Projects and Land read Sales through (plan §10, risk 11). Schema-only imports, never
// a service, so `modules/projects` and `modules/land` import it without a cycle (a test checks).
// Counts and values read live (not archived) units only: an archived unit can't be sold. The two
// refusals (unlink, area removal) count archived units too, as restoring brings them back.

const SOLD = sql`${units.status} in ('subscribed', 'allocated', 'handed_over')`

/** Counts per project as the grid's legend and Home read them, in one grouped query. */
export function unitCountColumns(today: string) {
  const priced = unitPriceOnSql(unitCurrentListSql(today))
  const available = sql`${units.status} = 'available'`
  return {
    total: sql<number>`count(*)::int`,
    // Available means sellable today as far as status and land go: blocked ones are their own.
    available: sql<number>`(count(*) filter (where ${available} and not ${unitBlockedSql}))::int`,
    reserved: sql<number>`(count(*) filter (where ${units.status} = 'reserved'))::int`,
    sold: sql<number>`(count(*) filter (where ${SOLD}))::int`,
    notReleased: sql<number>`(count(*) filter (where ${units.status} = 'not_released'))::int`,
    blocked: sql<number>`(count(*) filter (where ${unitBlockedSql}))::int`,
    noPrice: sql<number>`(count(*) filter (where ${available} and ${priced} is null))::int`,
  }
}

export const NO_UNITS: UnitCounts = {
  total: 0,
  available: 0,
  reserved: 0,
  sold: 0,
  notReleased: 0,
  blocked: 0,
  noPrice: 0,
}

/** Each project's live unit counts; projects without units are left out. */
export async function unitCounts(
  db: DbOrTx,
  organizationId: string,
  projectIds: readonly string[],
  today: string,
): Promise<Map<string, UnitCounts>> {
  if (projectIds.length === 0) return new Map()
  const rows = await db
    .select({ projectId: units.projectId, ...unitCountColumns(today) })
    .from(units)
    .where(
      and(
        eq(units.organizationId, organizationId),
        inArray(units.projectId, [...projectIds]),
        isNull(units.archivedAt),
      ),
    )
    .groupBy(units.projectId)
  return new Map(rows.map(({ projectId, ...counts }) => [projectId, counts]))
}

/** Live units and sold ones of a project, for its header ("Units 60 · 38 sold"). */
export async function projectUnitTotals(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
): Promise<{ total: number; sold: number }> {
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      sold: sql<number>`(count(*) filter (where ${SOLD}))::int`,
    })
    .from(units)
    .where(
      and(
        eq(units.organizationId, organizationId),
        eq(units.projectId, projectId),
        isNull(units.archivedAt),
      ),
    )
  return { total: row?.total ?? 0, sold: row?.sold ?? 0 }
}

/**
 * Whether the project has any unit, archived ones included (Projects' unlink refusal, question
 * 8): an archived unit can be restored, so archiving everything mustn't open a way to unlink a
 * blocked parcel and sell on it later.
 */
export async function projectHasUnits(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: units.id })
    .from(units)
    .where(and(eq(units.organizationId, organizationId), eq(units.projectId, projectId)))
    .limit(1)
  return row !== undefined
}

/**
 * Units per area of a project, archived ones included (Projects' "Block A has 20 units"
 * refusal): a restored unit must find its block still there.
 */
export async function areaUnitCounts(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  areaIds: readonly string[],
): Promise<Map<string, number>> {
  if (areaIds.length === 0) return new Map()
  const rows = await db
    .select({ areaId: units.areaId, n: sql<number>`count(*)::int` })
    .from(units)
    .where(
      and(
        eq(units.organizationId, organizationId),
        eq(units.projectId, projectId),
        inArray(units.areaId, [...areaIds]),
      ),
    )
    .groupBy(units.areaId)
  return new Map(rows.flatMap((r) => (r.areaId ? [[r.areaId, r.n] as const] : [])))
}

/**
 * Available live units of projects matching `projectsInView` (a condition on `projects`) linked
 * to a blocked parcel matching `parcelsInView` (a condition on `parcels`), valued at current list
 * prices: Land & legal's "24 units · ₦600m". One query.
 */
export async function unitsOnBlockedLand(
  db: DbOrTx,
  organizationId: string,
  scope: { projectsInView: SQL; parcelsInView: SQL },
  today: string,
): Promise<{ count: number; value: string; unpriced: number }> {
  const price = unitPriceOnSql(unitCurrentListSql(today))
  const result = await db.execute<{ n: number; value: string; unpriced: number }>(sql`
    select count(*)::int as n, round(coalesce(sum(p.price), 0), 2)::text as value,
      (count(*) filter (where p.price is null))::int as unpriced
    from ${units}
    join projects on projects.organization_id = ${units.organizationId}
      and projects.id = ${units.projectId}
    cross join lateral (select (${price})::numeric as price) p
    where ${units.organizationId} = ${organizationId} and ${units.archivedAt} is null
      and ${units.status} = 'available' and ${scope.projectsInView}
      and exists (
        select 1 from project_parcels lp
        join parcels on parcels.organization_id = lp.organization_id and parcels.id = lp.parcel_id
        join encumbrances le on le.organization_id = lp.organization_id
          and le.parcel_id = lp.parcel_id and le.status = 'active' and le.blocks_sales
        where lp.organization_id = units.organization_id and lp.project_id = units.project_id
          and ${scope.parcelsInView})`)
  const row = result.rows[0]
  return { count: row?.n ?? 0, value: row?.value ?? '0.00', unpriced: row?.unpriced ?? 0 }
}
