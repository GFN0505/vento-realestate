import { OPEN_PROJECT_STATUSES, type ProjectStatus } from '@vento/shared'
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { entities, projectParcels, projects } from '@/db/schema'

// What Land reads about the projects on its parcels (plan §2, risk 12). Schema imports only, so
// Land imports this without a cycle; a test fails if it imports a service.

export type ParcelProject = {
  id: string
  name: string
  status: ProjectStatus
  entityId: string
}

/**
 * Open projects (not archived; planning, approved or in construction) built on the parcel,
 * oldest first. Organization only: Land's archive rule holds whoever can see the project. A
 * project of an archived company is left out: it is read-only, so nobody could unlink it and
 * the parcel would be stuck.
 */
export async function openProjectsOnParcel(
  db: DbOrTx,
  organizationId: string,
  parcelId: string,
): Promise<ParcelProject[]> {
  return db
    .select({
      id: projects.id,
      name: projects.name,
      status: projects.status,
      entityId: projects.entityId,
    })
    .from(projectParcels)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, projectParcels.organizationId),
        eq(projects.id, projectParcels.projectId),
      ),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, projects.organizationId), eq(entities.id, projects.entityId)),
    )
    .where(
      and(
        eq(projectParcels.organizationId, organizationId),
        eq(projectParcels.parcelId, parcelId),
        isNull(projects.archivedAt),
        ne(entities.status, 'archived'),
        inArray(projects.status, [...OPEN_PROJECT_STATUSES]),
      ),
    )
    .orderBy(asc(projectParcels.createdAt), asc(projects.id))
}

/** Non-archived projects on each of these parcels, by name. */
export async function projectsOnParcels(
  db: DbOrTx,
  organizationId: string,
  parcelIds: readonly string[],
): Promise<Map<string, ParcelProject[]>> {
  const out = new Map<string, ParcelProject[]>()
  if (parcelIds.length === 0) return out
  const rows = await db
    .select({
      parcelId: projectParcels.parcelId,
      id: projects.id,
      name: projects.name,
      status: projects.status,
      entityId: projects.entityId,
    })
    .from(projectParcels)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, projectParcels.organizationId),
        eq(projects.id, projectParcels.projectId),
      ),
    )
    .where(
      and(
        eq(projectParcels.organizationId, organizationId),
        inArray(projectParcels.parcelId, [...parcelIds]),
        isNull(projects.archivedAt),
      ),
    )
    .orderBy(asc(projects.name), asc(projects.id))
  for (const { parcelId, ...p } of rows) out.set(parcelId, [...(out.get(parcelId) ?? []), p])
  return out
}
