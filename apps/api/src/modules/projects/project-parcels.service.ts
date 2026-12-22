import {
  ENCUMBRANCE_WORDS,
  type ParcelCandidate,
  type ParcelStatus,
  type ProjectDetail,
  type parcelCandidatesInput,
  parcelReference,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { assertModulePermission } from '@/access/assert-permission'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { entities, parcels, projectParcels, projects } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit } from '@/modules/audit/audit.service'
import { encumbranceSummaries } from '@/modules/land/encumbrance-read'
import { parcelEntityJoin, parcelScope } from '@/modules/land/land-access'
import { searchCondition } from '@/modules/land/parcels.service'
import { blockedParcels } from '@/modules/land/sales-block'
import { projectHasUnits } from '@/modules/sales/project-units'
import { assertWritable, loadProject, projectScope, projectTarget } from './project-access'
import { projectDetail } from './project-read'
import { insertLink, linkMetadata, lockLinkableParcels } from './project-writes'

// A project's parcels (plan §2, §4): the Link parcel sheet's search, link and unlink. Linking
// needs Projects edit (middleware) and Land & title view (here, with who to ask); the parcel must
// be in the viewer's companies. Blocks and encumbrances are Land's rule, read now.

const NOT_ACQUIRED: readonly ParcelStatus[] = ['prospect', 'under_acquisition']

async function assertCanSeeLand(ctx: ServiceContext): Promise<void> {
  await assertModulePermission(ctx, 'land', 'view', 'link parcels to projects')
  if (!ctx.features.has('land')) throw notFound()
}

/** Non-archived parcels in the viewer's companies, by reference, with the sheet's notes. */
export async function parcelCandidates(
  ctx: ServiceContext,
  input: z.output<typeof parcelCandidatesInput>,
) {
  await assertCanSeeLand(ctx)
  const project = input.projectId ? await loadProject(ctx.db, ctx, input.projectId) : null
  const where = and(parcelScope(ctx), isNull(parcels.archivedAt), searchCondition(input.q))
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          id: parcels.id,
          referenceNumber: parcels.referenceNumber,
          name: parcels.name,
          status: parcels.status,
          entityId: parcels.entityId,
          entityName: entities.name,
        })
        .from(parcels)
        .innerJoin(entities, parcelEntityJoin)
        .where(where)
        .orderBy(asc(parcels.referenceNumber))
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(parcels).where(where),
  ])
  const ids = rows.map((r) => r.id)
  const [blocks, summaries, linked] = await runQueries(ctx.db, [
    () => blockedParcels(ctx.db, ctx, ids),
    () => encumbranceSummaries(ctx.db, ctx.organizationId, ids, false),
    () => linkedProjects(ctx, ids),
  ])
  const items = rows.map(
    (r): ParcelCandidate => ({
      parcelId: r.id,
      reference: parcelReference(r.referenceNumber),
      name: r.name,
      status: r.status,
      entityId: r.entityId,
      entityName: r.entityName,
      otherCompany: project !== null && project.entityId !== r.entityId,
      notAcquired: NOT_ACQUIRED.includes(r.status),
      blocked: blocks.has(r.id),
      encumbered: summaries.has(r.id),
      linkedTo: linked.get(r.id) ?? [],
    }),
  )
  return toPage(items, input, count?.n ?? 0)
}

/** Non-archived projects in the viewer's scope on each parcel ("Already on Parkview Residences"). */
async function linkedProjects(ctx: ServiceContext, parcelIds: string[]) {
  const out = new Map<string, { id: string; name: string }[]>()
  if (parcelIds.length === 0) return out
  const rows = await ctx.db
    .select({ parcelId: projectParcels.parcelId, id: projects.id, name: projects.name })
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
        projectScope(ctx),
        isNull(projects.archivedAt),
        inArray(projectParcels.parcelId, parcelIds),
      ),
    )
    .orderBy(asc(projects.name))
  for (const { parcelId, ...p } of rows) out.set(parcelId, [...(out.get(parcelId) ?? []), p])
  return out
}

/** Link a parcel; linking one already linked answers the project as it is. */
export async function linkParcel(
  ctx: ServiceContext,
  input: { projectId: string; parcelId: string },
): Promise<ProjectDetail> {
  await assertCanSeeLand(ctx)
  return ctx.db.transaction(async (tx) => {
    const project = await loadProject(tx, ctx, input.projectId, { lock: true })
    assertWritable(project)
    const [parcel] = await lockLinkableParcels(tx, ctx, [input.parcelId])
    if (!parcel) throw notFound()
    const [existing] = await tx
      .select({ id: projectParcels.id })
      .from(projectParcels)
      .where(
        and(
          eq(projectParcels.organizationId, ctx.organizationId),
          eq(projectParcels.projectId, project.id),
          eq(projectParcels.parcelId, parcel.id),
        ),
      )
    if (!existing) await insertLink(tx, ctx, project, parcel)
    return projectDetail(tx, ctx, project.id)
  })
}

/**
 * Sales slice 1 (question 8): a blocked parcel stays linked to a project with units, so the block
 * can't be dodged by unlinking, whether or not Sales is available now (units existing is what
 * matters). The project lock serialises this with adding units.
 */
async function assertNotDodgingBlock(
  tx: DbOrTx,
  ctx: ServiceContext,
  projectId: string,
  parcel: { id: string; name: string },
): Promise<void> {
  const block = (await blockedParcels(tx, ctx, [parcel.id])).get(parcel.id)
  if (!block || !(await projectHasUnits(tx, ctx.organizationId, projectId))) return
  throw conflict(
    'parcel_blocks_units',
    `${parcel.name} has an active ${ENCUMBRANCE_WORDS[block.type]}. Clear it before unlinking it from a project with units.`,
  )
}

/** Unlink (a hard delete: the history is in the audit trail); Undo links it again. */
export async function unlinkParcel(
  ctx: ServiceContext,
  input: { projectId: string; parcelId: string },
): Promise<ProjectDetail> {
  await assertCanSeeLand(ctx)
  return ctx.db.transaction(async (tx) => {
    const project = await loadProject(tx, ctx, input.projectId, { lock: true })
    assertWritable(project)
    // Archived parcels can be unlinked; a parcel outside the viewer's companies can't.
    const [parcel] = await tx
      .select({ id: parcels.id, referenceNumber: parcels.referenceNumber, name: parcels.name })
      .from(parcels)
      .where(and(parcelScope(ctx), eq(parcels.id, input.parcelId)))
    if (!parcel) throw notFound()
    await assertNotDodgingBlock(tx, ctx, project.id, parcel)
    const [removed] = await tx
      .delete(projectParcels)
      .where(
        and(
          eq(projectParcels.organizationId, ctx.organizationId),
          eq(projectParcels.projectId, project.id),
          eq(projectParcels.parcelId, parcel.id),
        ),
      )
      .returning({ id: projectParcels.id })
    if (!removed) throw notFound()
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.project.parcel_unlinked',
      actor: actorOf(ctx),
      target: projectTarget(project),
      metadata: linkMetadata(project, parcel),
    })
    return projectDetail(tx, ctx, project.id)
  })
}
