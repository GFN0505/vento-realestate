import type { CountLimitKey, FeatureKey } from '@vento/shared'
import { and, count, eq, isNull, ne, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import {
  boqItems,
  entities,
  parcels,
  projects,
  purchaseOrders,
  salesApplications,
  units,
} from '@/db/schema'

type Counter = (db: DbOrTx, organizationId: string) => Promise<number>

async function activeEntities(db: DbOrTx, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(entities)
    .where(and(eq(entities.organizationId, organizationId), eq(entities.status, 'active')))
  return row?.n ?? 0
}

/** Active members plus invitations still waiting for an answer (expired ones don't count). */
async function peopleInOrInvited(db: DbOrTx, organizationId: string): Promise<number> {
  const result = await db.execute<{ n: number }>(sql`
    select
      (select count(*) from members
        where organization_id = ${organizationId} and status = 'active')::int
      + (select count(*) from invitations
        where organization_id = ${organizationId} and status = 'pending' and expires_at > now())::int
      as n
  `)
  return result.rows[0]?.n ?? 0
}

/**
 * What counts against each limit. Archived records never count. A module registers its counter
 * when it ships (projects with the Projects module); until then that limit isn't enforced.
 */
export const LIMIT_USAGE: Partial<Record<CountLimitKey, Counter>> = {
  entities: activeEntities,
  members: peopleInOrInvited,
  projects: projectsCountingAgainstPlan,
}

/** Not archived and not handed over (spec question 15; countsAgainstPlan in shared). */
async function projectsCountingAgainstPlan(db: DbOrTx, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        isNull(projects.archivedAt),
        ne(projects.status, 'handed_over'),
      ),
    )
  return row?.n ?? 0
}

/** Projects not archived: what Projects would hide if it became unavailable. */
async function activeProjects(db: DbOrTx, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), isNull(projects.archivedAt)))
  return row?.n ?? 0
}

/** Parcels not archived: what Land & title would hide if it became unavailable. */
async function activeParcels(db: DbOrTx, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(parcels)
    .where(and(eq(parcels.organizationId, organizationId), isNull(parcels.archivedAt)))
  return row?.n ?? 0
}

/** BoQ items: what BoQ and budget would hide if it became unavailable (their weights stay). */
async function boqItemCount(db: DbOrTx, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(boqItems)
    .where(eq(boqItems.organizationId, organizationId))
  return row?.n ?? 0
}

/** Purchase orders: what Procurement would hide if it became unavailable (plan §11). */
async function purchaseOrderCount(db: DbOrTx, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.organizationId, organizationId))
  return row?.n ?? 0
}

/** Sales slice 4: applications, whatever their status (all drop out of view). */
async function applicationCount(db: DbOrTx, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(salesApplications)
    .where(eq(salesApplications.organizationId, organizationId))
  return row?.n ?? 0
}

/**
 * Records that drop out of view when a feature becomes unavailable, for the command warning
 * ("Lekki Partners Ltd has 214 records in Sales"). Modules register theirs when they ship.
 */
/** Sales slice 1: live (not archived) units. */
async function liveUnits(db: DbOrTx, organizationId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(units)
    .where(and(eq(units.organizationId, organizationId), isNull(units.archivedAt)))
  return row?.n ?? 0
}

export const FEATURE_RECORD_COUNTERS: Partial<Record<FeatureKey, Counter>> = {
  land: activeParcels,
  projects: activeProjects,
  'projects.costs': boqItemCount,
  'projects.procurement': purchaseOrderCount,
  sales: liveUnits,
  'sales.applications': applicationCount,
}
