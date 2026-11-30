import {
  type Bbox,
  currentStageOf,
  type MapSetup,
  type MapTiles,
  type ParcelsMapOutput,
  parcelReference,
  type parcelsMapInput,
} from '@vento/shared'
import { and, asc, eq, gte, lte, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import { parcelBoundaries, parcels } from '@/db/schema'
import { pageOffset } from '@/lib/paginate'
import { defaultsOn, offeredSystems, toOption } from './geo/coordinate-systems'
import { lagosToday, parcelScope } from './land-access'
import { stageSummaries } from './parcel-read'
import {
  filterCondition,
  inProgressCondition,
  parcelEncumberedSql,
  searchCondition,
} from './parcels.service'
import { parcelBlockedSql } from './sales-block'

// The Map view (slice 3 plan §4) and what every map needs. `parcels.map` is a paginated list
// bounded twice, by the viewport and by 200 a page, with the list's own filters, search and
// company rules reused exactly. A feature is small: no cost, seller, beacons or claimant.

type MapInput = z.output<typeof parcelsMapInput>

const boundaryJoin = and(
  eq(parcelBoundaries.organizationId, parcels.organizationId),
  eq(parcelBoundaries.parcelId, parcels.id),
)

const hasBoundary = sql`exists (select 1 from parcel_boundaries b
  where b.organization_id = ${parcels.organizationId} and b.parcel_id = ${parcels.id})`

/** Boundaries whose bbox meets the viewport. */
function viewportCondition(bbox: Bbox | undefined): SQL | undefined {
  if (!bbox) return undefined
  const [west, south, east, north] = bbox.map(String) as [string, string, string, string]
  return and(
    lte(parcelBoundaries.minLat, north),
    gte(parcelBoundaries.maxLat, south),
    lte(parcelBoundaries.minLng, east),
    gte(parcelBoundaries.maxLng, west),
  )
}

/**
 * Page `page` of the parcels with a boundary in the viewport, by reference. `extent` and
 * `withoutBoundary` ignore the viewport, so the map can fit everything and say what's missing.
 */
export async function parcelsMap(ctx: ServiceContext, input: MapInput): Promise<ParcelsMapOutput> {
  const matching = and(
    parcelScope(ctx),
    input.entityId ? eq(parcels.entityId, input.entityId) : undefined,
    filterCondition(input.filter),
    searchCondition(input.q),
  )
  const where = and(matching, viewportCondition(input.bbox))
  const { limit, offset } = pageOffset(input)
  const [rows, [count], [extent], [missing]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          id: parcels.id,
          referenceNumber: parcels.referenceNumber,
          name: parcels.name,
          area: parcels.area,
          lga: parcels.lga,
          sizeSqm: parcels.sizeSqm,
          status: parcels.status,
          blocked: sql<boolean>`${parcelBlockedSql}`,
          encumbered: sql<boolean>`${parcelEncumberedSql}`,
          // The list's In progress chip, exactly (not titled, any stage under way).
          inProgress: sql<boolean>`${inProgressCondition}`,
          centroidLng: parcelBoundaries.centroidLng,
          centroidLat: parcelBoundaries.centroidLat,
          ring: parcelBoundaries.ringWgs84,
        })
        .from(parcels)
        .innerJoin(parcelBoundaries, boundaryJoin)
        .where(where)
        .orderBy(asc(parcels.referenceNumber))
        .limit(limit)
        .offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(parcels)
        .innerJoin(parcelBoundaries, boundaryJoin)
        .where(where),
    () =>
      ctx.db
        .select({
          west: sql<string | null>`min(${parcelBoundaries.minLng})`,
          south: sql<string | null>`min(${parcelBoundaries.minLat})`,
          east: sql<string | null>`max(${parcelBoundaries.maxLng})`,
          north: sql<string | null>`max(${parcelBoundaries.maxLat})`,
        })
        .from(parcels)
        .innerJoin(parcelBoundaries, boundaryJoin)
        .where(matching),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(parcels)
        .where(and(matching, sql`not ${hasBoundary}`)),
  ])
  const stages = await stageSummaries(
    ctx.db,
    ctx.organizationId,
    rows.map((r) => r.id),
  )
  return {
    items: rows.map((r) => {
      const current = currentStageOf(stages.get(r.id) ?? [])
      return {
        id: r.id,
        reference: parcelReference(r.referenceNumber),
        name: r.name,
        area: r.area,
        lga: r.lga,
        sizeSqm: r.sizeSqm,
        status: r.status,
        inProgress: r.inProgress,
        currentStage: current ? { type: current.type, status: current.status } : null,
        encumbrance: { blocked: r.blocked, encumbered: r.encumbered },
        centroid: [Number(r.centroidLng), Number(r.centroidLat)],
        ring: r.ring,
      }
    }),
    page: input.page,
    pageSize: input.pageSize,
    total: count?.n ?? 0,
    extent:
      extent?.west && extent.south && extent.east && extent.north
        ? [Number(extent.west), Number(extent.south), Number(extent.east), Number(extent.north)]
        : null,
    withoutBoundary: missing?.n ?? 0,
  }
}

/** Tiles from configuration, the offered systems and each state's default effective today. */
export async function mapSetup(
  ctx: Pick<ServiceContext, 'db'>,
  tiles: MapTiles | null,
  today: string = lagosToday(),
): Promise<MapSetup> {
  const offered = await offeredSystems(ctx.db)
  return {
    tiles,
    coordinateSystems: offered.map(toOption),
    defaults: await defaultsOn(ctx.db, today, offered),
  }
}
