import { ENCUMBRANCE_TYPES, type UnitBlock } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { parcels, projectParcels } from '@/db/schema'
import { blockedParcels } from '@/modules/land/sales-block'
import { seesParcel } from '@/modules/projects/project-parcels-read'

// How the land block reaches the grid and the unit sheet (plan §2): Land's rule read now
// (decision 0027), once per project, never copied into a Sales table. Two queries whatever the
// number of projects or units: their parcel links, then blockedParcels on
// encumbrances_blocking_idx. A parcel the viewer can't see gives the type only (risk 13).

type Ctx = Pick<ServiceContext, 'organizationId' | 'member' | 'features'>

export type ProjectBlock = {
  block: UnitBlock | null
  /** Land is available and the project has no linked parcel: "Link the land … before selling". */
  needsParcel: boolean
}

const OPEN: ProjectBlock = { block: null, needsParcel: false }

export async function projectBlocks(
  db: DbOrTx,
  ctx: Ctx,
  projectIds: readonly string[],
): Promise<Map<string, ProjectBlock>> {
  const out = new Map<string, ProjectBlock>()
  if (projectIds.length === 0) return out
  const links = await db
    .select({
      projectId: projectParcels.projectId,
      parcelId: parcels.id,
      name: parcels.name,
      entityId: parcels.entityId,
    })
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
        inArray(projectParcels.projectId, [...projectIds]),
      ),
    )
  const blocks = await blockedParcels(
    db,
    ctx,
    links.map((l) => l.parcelId),
  )
  const landOn = ctx.features.has('land')
  for (const projectId of projectIds) {
    const own = links.filter((l) => l.projectId === projectId)
    const blocked = own.flatMap((l) => {
      const b = blocks.get(l.parcelId)
      return b ? [{ ...b, link: l }] : []
    })
    // The most serious type first (the catalog's order), then the parcel's name.
    const top = blocked.sort(
      (a, b) =>
        ENCUMBRANCE_TYPES.indexOf(a.type) - ENCUMBRANCE_TYPES.indexOf(b.type) ||
        a.link.name.localeCompare(b.link.name),
    )[0]
    const sees = top ? landOn && seesParcel(ctx, top.link.entityId) : false
    out.set(projectId, {
      block: top
        ? {
            encumbranceType: top.type,
            parcelId: sees ? top.link.parcelId : null,
            parcelName: sees ? top.link.name : null,
            reference: sees ? top.reference : null,
          }
        : null,
      needsParcel: landOn && own.length === 0,
    })
  }
  return out
}

export async function projectBlock(db: DbOrTx, ctx: Ctx, projectId: string): Promise<ProjectBlock> {
  return (await projectBlocks(db, ctx, [projectId])).get(projectId) ?? OPEN
}
