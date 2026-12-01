import { MAX_PROJECT_PARCELS, parcelReference, projectPercent } from '@vento/shared'
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { parcels, projectParcels, projectPhases, projects } from '@/db/schema'
import { badRequest, conflict, isUniqueViolation, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { parcelScope } from '@/modules/land/land-access'
import { inProjectScope, type ProjectRecord, projectTarget } from './project-access'
import { seesParcel } from './project-parcels-read'

// Writes several Projects services share: the name rule, parcel links and the plan's version.

const NAME_IN_SCOPE = (name: string) => `There's already a project called ${name}.`
const NAME_ELSEWHERE = "There's already a project with this name. Choose another name."

/**
 * CONFLICT `name_taken` when another non-archived project in the organization has this name
 * (any case). Outside the viewer's companies it says so without naming or linking it.
 */
export async function assertNameFree(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  name: string,
  excludeId?: string,
): Promise<void> {
  const [row] = await tx
    .select({ id: projects.id, entityId: projects.entityId })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, ctx.organizationId),
        isNull(projects.archivedAt),
        sql`lower(${projects.name}) = lower(${name})`,
        excludeId ? ne(projects.id, excludeId) : undefined,
      ),
    )
    .limit(1)
  if (!row) return
  const inScope = inProjectScope(ctx.member, row)
  throw conflict('name_taken', inScope ? NAME_IN_SCOPE(name) : NAME_ELSEWHERE)
}

/** The partial unique index caught a name taken by a write that raced the check. */
export function nameRace(error: unknown): unknown {
  return isUniqueViolation(error, 'projects_org_name_unique')
    ? conflict('name_taken', NAME_ELSEWHERE)
    : error
}

export type LinkableParcel = { id: string; referenceNumber: number; name: string; entityId: string }

/**
 * Non-archived parcels in the viewer's companies, locked FOR SHARE in id order (after the
 * project's FOR UPDATE): Land's archive locks the parcel FOR UPDATE and then reads the links, so
 * a link and an archive of one parcel run one after the other. Any id outside → NOT_FOUND (an
 * archived parcel gets the same answer).
 */
export async function lockLinkableParcels(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member' | 'features'>,
  ids: readonly string[],
): Promise<LinkableParcel[]> {
  if (ids.length === 0) return []
  if (!ctx.features.has('land')) throw notFound()
  const rows = await tx
    .select({
      id: parcels.id,
      referenceNumber: parcels.referenceNumber,
      name: parcels.name,
      entityId: parcels.entityId,
    })
    .from(parcels)
    .where(and(parcelScope(ctx), isNull(parcels.archivedAt), inArray(parcels.id, [...ids])))
    .orderBy(asc(parcels.id))
    .for('share')
  if (rows.length !== new Set(ids).size) throw notFound()
  return rows
}

/**
 * Before a status change or restore makes a project open again: its linked parcels, locked FOR
 * SHARE in id order after the project's FOR UPDATE (the order linking uses), and CONFLICT
 * `parcel_archived` if one is archived, so an open project never sits on an archived parcel.
 * Land's archive locks the parcel FOR UPDATE and then reads the open projects, so the two queue.
 * The parcel is named only to someone who can see it. Without Land the links can't be managed,
 * so refusing would strand the project (as Land skips its rule without Projects, risk 6).
 */
export async function assertLinkedParcelsLive(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member' | 'features'>,
  projectId: string,
): Promise<void> {
  if (!ctx.features.has('land')) return
  const rows = await tx
    .select({ name: parcels.name, entityId: parcels.entityId, archivedAt: parcels.archivedAt })
    .from(projectParcels)
    .innerJoin(
      parcels,
      and(
        eq(parcels.organizationId, projectParcels.organizationId),
        eq(parcels.id, projectParcels.parcelId),
      ),
    )
    .where(
      and(
        eq(projectParcels.organizationId, ctx.organizationId),
        eq(projectParcels.projectId, projectId),
      ),
    )
    .orderBy(asc(parcels.id))
    .for('share', { of: parcels })
  const archived = rows.filter((r) => r.archivedAt !== null)
  if (archived.length === 0) return
  const shown = archived.find((r) => seesParcel(ctx, r.entityId))
  throw conflict(
    'parcel_archived',
    shown
      ? `${shown.name} has been archived. Restore it or unlink it first.`
      : "A parcel in a company you can't see has been archived. Ask an owner to restore or unlink it.",
  )
}

/** Links a parcel (the caller locked both) and audits it. */
export async function insertLink(
  tx: DbOrTx,
  ctx: ServiceContext,
  project: Pick<ProjectRecord, 'id' | 'name' | 'entityId'>,
  parcel: LinkableParcel,
): Promise<void> {
  const [{ n } = { n: 0 }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(projectParcels)
    .where(
      and(
        eq(projectParcels.organizationId, ctx.organizationId),
        eq(projectParcels.projectId, project.id),
      ),
    )
  if (n >= MAX_PROJECT_PARCELS) {
    throw badRequest(
      'too_many_parcels',
      `A project can be on up to ${MAX_PROJECT_PARCELS} parcels. Unlink one first.`,
    )
  }
  await tx.insert(projectParcels).values({
    organizationId: ctx.organizationId,
    projectId: project.id,
    parcelId: parcel.id,
    linkedByUserId: ctx.user.id,
  })
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'projects.project.parcel_linked',
    actor: actorOf(ctx),
    target: projectTarget(project),
    metadata: linkMetadata(project, parcel),
  })
}

/** The parcel's id and reference only: its name is read when the event is (it may be hidden). */
export function linkMetadata(
  project: Pick<ProjectRecord, 'entityId'>,
  parcel: Pick<LinkableParcel, 'id' | 'referenceNumber'>,
) {
  return {
    entityId: project.entityId,
    parcelId: parcel.id,
    parcelReference: parcelReference(parcel.referenceNumber),
  }
}

/**
 * After a plan change: the project % again from the phases and their budgets (stored, so lists
 * sort on it) and plan_version + 1, under the project's lock. Returns the new plan version.
 */
export async function refreshPlan(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  project: Pick<ProjectRecord, 'id' | 'planVersion'>,
): Promise<number> {
  const phases = await tx
    .select({
      phase: projectPhases.phase,
      percentComplete: projectPhases.percentComplete,
      budget: projectPhases.budget,
    })
    .from(projectPhases)
    .where(
      and(
        eq(projectPhases.organizationId, ctx.organizationId),
        eq(projectPhases.projectId, project.id),
      ),
    )
  const planVersion = project.planVersion + 1
  await tx
    .update(projects)
    .set({ progressPercent: projectPercent(phases), planVersion })
    .where(and(eq(projects.organizationId, ctx.organizationId), eq(projects.id, project.id)))
  return planVersion
}
