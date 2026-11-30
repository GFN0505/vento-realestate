import {
  hasPermission,
  type ParcelStatus,
  type ProjectBanner,
  type ProjectDetail,
  parcelReference,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import type { MemberContext, ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { entities, parcels, projectParcels } from '@/db/schema'
import { encumbranceSummaries } from '@/modules/land/encumbrance-read'
import { blockedParcels } from '@/modules/land/sales-block'
import type { ProjectRecord } from './project-access'

// The project page's Parcels card and banners (plan §4–§5). The banners are Land's rule read now
// (decision 0027): nothing about an encumbrance is copied into Projects. A parcel the viewer
// can't see (no Land & title view, or another company) is counted, never named; the holder of a
// mortgage or caveat is never named here at all (plan §13 risk 8).

type Ctx = Pick<ServiceContext, 'organizationId' | 'member' | 'features'>

const NOT_ACQUIRED: readonly ParcelStatus[] = ['prospect', 'under_acquisition']

/** The viewer may see this parcel: Land & title view and the parcel's company in their limit. */
export function seesParcel(
  ctx: { member: Pick<MemberContext, 'permissions' | 'entityIds'> },
  entityId: string,
): boolean {
  if (!hasPermission(ctx.member.permissions, 'land', 'view')) return false
  return ctx.member.entityIds === null || ctx.member.entityIds.includes(entityId)
}

export async function linkedParcels(db: DbOrTx, organizationId: string, projectId: string) {
  return db
    .select({
      parcelId: parcels.id,
      referenceNumber: parcels.referenceNumber,
      name: parcels.name,
      status: parcels.status,
      entityId: parcels.entityId,
      entityName: entities.name,
      archivedAt: parcels.archivedAt,
    })
    .from(projectParcels)
    .innerJoin(
      parcels,
      and(
        eq(parcels.organizationId, projectParcels.organizationId),
        eq(parcels.id, projectParcels.parcelId),
      ),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, parcels.organizationId), eq(entities.id, parcels.entityId)),
    )
    .where(
      and(
        eq(projectParcels.organizationId, organizationId),
        eq(projectParcels.projectId, projectId),
      ),
    )
    .orderBy(asc(parcels.referenceNumber))
}

export async function parcelPart(
  db: DbOrTx,
  ctx: Ctx,
  project: Pick<ProjectRecord, 'id' | 'entityId'>,
): Promise<{ parcels: ProjectDetail['parcels']; banners: ProjectBanner[] }> {
  const links = await linkedParcels(db, ctx.organizationId, project.id)
  const landOn = ctx.features.has('land')
  const ids = links.map((l) => l.parcelId)
  const [blocks, summaries] = await runQueries(db, [
    () => blockedParcels(db, ctx, ids),
    () => encumbranceSummaries(db, ctx.organizationId, ids, false),
  ])
  const visible = (l: (typeof links)[number]) => landOn && seesParcel(ctx, l.entityId)
  const blocked: ProjectBanner[] = []
  const encumbered: ProjectBanner[] = []
  for (const l of links) {
    const block = blocks.get(l.parcelId)
    const sees = visible(l)
    if (block) {
      // A hidden parcel keeps only the type, so the project's people know why sales are
      // blocked; its name, reference and dates stay with Land (plan §13 risk 13).
      blocked.push({
        kind: 'blocked',
        parcelId: sees ? l.parcelId : null,
        parcelName: sees ? l.name : null,
        encumbranceType: block.type,
        reference: sees ? block.reference : null,
      })
      continue
    }
    const summary = summaries.get(l.parcelId)
    if (summary && sees && !l.archivedAt) {
      encumbered.push({
        kind: 'encumbered',
        parcelId: l.parcelId,
        parcelName: l.name,
        encumbranceType: summary.top.type,
      })
    }
  }
  const shown = links.filter(visible)
  return {
    parcels: landOn
      ? {
          items: shown.map((l) => ({
            parcelId: l.parcelId,
            reference: parcelReference(l.referenceNumber),
            name: l.name,
            status: l.status,
            entityName: l.entityName,
            otherCompany: l.entityId !== project.entityId,
            notAcquired: NOT_ACQUIRED.includes(l.status),
            archived: l.archivedAt !== null,
          })),
          hiddenCount: links.length - shown.length,
        }
      : null,
    banners: [...blocked, ...encumbered],
  }
}
