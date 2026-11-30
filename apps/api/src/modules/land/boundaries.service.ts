import {
  type Beacon,
  BOUNDARY_TOO_LARGE_MESSAGE,
  type BoundaryValues,
  boundaryAreaSqm,
  boundaryTooLarge,
  type CheckBoundaryOutput,
  type checkBoundaryInput,
  hasPermission,
  type NigerianState,
  type OverlapResult,
  type ParcelBoundary,
  type removeBoundaryInput,
  type setBoundaryInput,
  surveyPlanSqm,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { parcelBoundaries, parcels } from '@/db/schema'
import { badRequest, notFound, tooManyRequests } from '@/lib/errors'
import type { RateLimiter } from '@/lib/rate-limit'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  type BoundaryRecord,
  fromStoredBeacons,
  loadBoundary,
  toParcelBoundary,
  toStoredBeacons,
} from './boundary-read'
import { type CoordinateSystemRow, systemForNewBoundary } from './geo/coordinate-systems'
import { findOverlaps, type OverlapSubject } from './geo/overlaps'
import { type Placement, placeBeacons } from './geo/reproject'
import {
  assertPermission,
  assertWritable,
  BOUNDARY_EVENTS,
  lastChangedBy,
  loadParcel,
  parcelTarget,
  staleConflict,
} from './land-access'

// Boundaries (slice 3 plan §2–§6): check while editing, set (add or replace) and remove. The
// beacons are stored as typed; everything else is derived here at save. Every write locks the
// parcel, then the boundary, and moves parcels.boundary_version, which is the boundary's
// version. Overlaps are worked out on every read and never stored. No approval (owner, question
// 8): the full before and after are in the audit trail.

type CheckInput = z.output<typeof checkBoundaryInput>
type SetInput = z.output<typeof setBoundaryInput>
type RemoveInput = z.output<typeof removeBoundaryInput>

/** Checks a person may run a minute: the sheet debounces, so this is far above real use. */
export const BOUNDARY_CHECKS_PER_MINUTE = 60

/** TOO_MANY_REQUESTS past 60 checks a minute for one member (no sweeping the map by beacons). */
export function assertCheckAllowed(
  limiter: RateLimiter,
  ctx: Pick<ServiceContext, 'organizationId' | 'user'>,
): void {
  const wait = limiter.hit(
    `landBoundaryCheck:${ctx.organizationId}:${ctx.user.id}`,
    BOUNDARY_CHECKS_PER_MINUTE,
    60_000,
  )
  if (wait > 0) {
    throw tooManyRequests(
      "You've checked a lot of boundaries this minute. Try again shortly.",
      wait,
    )
  }
}

/** A boundary as it would be saved: the system, the area and where it is on the map. */
type Derived = {
  system: CoordinateSystemRow
  beacons: Beacon[]
  areaSqm: string
  surveyPlanAreaSqm: string | null
  placement: Placement
}

async function derive(
  db: DbOrTx,
  boundary: BoundaryValues,
  state: NigerianState | undefined,
): Promise<Derived> {
  if (boundaryTooLarge(boundary.beacons)) {
    throw badRequest('boundary_too_large', BOUNDARY_TOO_LARGE_MESSAGE)
  }
  const system = await systemForNewBoundary(db, boundary.coordinateSystemId)
  return {
    system,
    beacons: boundary.beacons,
    areaSqm: boundaryAreaSqm(boundary.beacons),
    surveyPlanAreaSqm: surveyPlanSqm(boundary.surveyPlanArea),
    placement: placeBeacons(system, boundary.beacons, state),
  }
}

const gridOf = (beacons: readonly Beacon[]): [number, number][] =>
  beacons.map((b) => [Number(b.easting), Number(b.northing)])

function subjectOf(parcelId: string | undefined, d: Derived): OverlapSubject {
  return {
    ...(parcelId && { parcelId }),
    systemCode: d.system.code,
    grid: gridOf(d.beacons),
    ring: d.placement.ring,
    bbox: d.placement.bbox,
    areaSqm: d.areaSqm,
  }
}

function subjectOfRecord(b: BoundaryRecord): OverlapSubject {
  return {
    parcelId: b.parcelId,
    systemCode: b.system.code,
    grid: gridOf(fromStoredBeacons(b.beacons)),
    ring: b.ring,
    bbox: b.bbox,
    areaSqm: b.areaSqm,
  }
}

/**
 * Checking needs Land & title create (adding a parcel) or edit (changing one): a viewer can't
 * probe for parcels by sending beacons. The middleware has checked view.
 */
async function assertCanDrawBoundaries(ctx: ServiceContext): Promise<void> {
  const p = ctx.member.permissions
  if (hasPermission(p, 'land', 'create') || hasPermission(p, 'land', 'edit')) return
  await assertPermission(ctx, 'edit', 'add boundaries')
}

/**
 * Live while editing: the area, the map ring, the placement warnings and the overlaps. Writes
 * nothing. The state is the parcel's when there is one, else Add parcel's.
 */
export async function checkBoundary(
  ctx: ServiceContext,
  input: CheckInput,
): Promise<CheckBoundaryOutput> {
  await assertCanDrawBoundaries(ctx)
  const parcel = input.parcelId ? await loadParcel(ctx.db, ctx, input.parcelId) : null
  const state = (parcel?.state as NigerianState | undefined) ?? input.state
  const d = await derive(ctx.db, input.boundary, state)
  return {
    areaSqm: d.areaSqm,
    ring: d.placement.ring,
    bbox: d.placement.bbox,
    outsideAreaOfUse: d.placement.outsideAreaOfUse,
    outsideState: d.placement.outsideState,
    swapSuggested: d.placement.swapSuggested,
    ...(await findOverlaps(ctx.db, ctx, subjectOf(input.parcelId, d))),
  }
}

/** The audit trail's view of a boundary: the full beacons are its history. */
function auditState(b: {
  systemLabel: string
  beacons: readonly Beacon[]
  areaSqm: string
  surveyPlanAreaSqm: string | null
}) {
  return {
    coordinateSystem: b.systemLabel,
    beacons: toStoredBeacons(b.beacons),
    areaSqm: b.areaSqm,
    surveyPlanAreaSqm: b.surveyPlanAreaSqm,
  }
}

type LockedParcel = {
  id: string
  name: string
  entityId: string
  state: string
  boundaryVersion: number
}

/** CONFLICT `stale`, naming who last set or removed the boundary. */
async function staleBoundary(tx: DbOrTx, ctx: ServiceContext, parcelId: string): Promise<never> {
  const name = await lastChangedBy(tx, ctx.organizationId, parcelId, BOUNDARY_EVENTS)
  throw staleConflict(name, 'boundary')
}

/** Moves the parcel's boundary version, under the parcel's lock the caller holds. */
async function bumpBoundaryVersion(
  tx: DbOrTx,
  ctx: ServiceContext,
  parcel: LockedParcel,
): Promise<number> {
  const version = parcel.boundaryVersion + 1
  await tx
    .update(parcels)
    .set({ boundaryVersion: version })
    .where(and(eq(parcels.organizationId, ctx.organizationId), eq(parcels.id, parcel.id)))
  return version
}

/**
 * Adds or replaces the boundary of a parcel the caller has locked and found writable, inside
 * their transaction. `expectedVersion` is the parcel's boundary version as loaded; anything else
 * is CONFLICT `stale`. Returns what was saved.
 */
export async function writeBoundary(
  tx: DbOrTx,
  ctx: ServiceContext,
  parcel: LockedParcel,
  boundary: BoundaryValues,
  options: { expectedVersion: number; fromAdd: boolean },
): Promise<Derived> {
  if (parcel.boundaryVersion !== options.expectedVersion) await staleBoundary(tx, ctx, parcel.id)
  const existing = await loadBoundary(tx, ctx.organizationId, parcel.id, { lock: true })
  const d = await derive(tx, boundary, parcel.state as NigerianState)
  const [lng, lat] = d.placement.centroid
  const [west, south, east, north] = d.placement.bbox
  const values = {
    coordinateSystemId: d.system.id,
    beacons: toStoredBeacons(d.beacons),
    areaSqm: d.areaSqm,
    surveyPlanAreaSqm: d.surveyPlanAreaSqm,
    ringWgs84: d.placement.ring,
    minLng: String(west),
    minLat: String(south),
    maxLng: String(east),
    maxLat: String(north),
    centroidLng: String(lng),
    centroidLat: String(lat),
    setByUserId: ctx.user.id,
  }
  if (existing) {
    await tx
      .update(parcelBoundaries)
      .set(values)
      .where(
        and(
          eq(parcelBoundaries.organizationId, ctx.organizationId),
          eq(parcelBoundaries.id, existing.id),
        ),
      )
  } else {
    await tx
      .insert(parcelBoundaries)
      .values({ ...values, organizationId: ctx.organizationId, parcelId: parcel.id })
  }
  const version = await bumpBoundaryVersion(tx, ctx, parcel)
  const before = existing && {
    systemLabel: existing.system.label,
    beacons: fromStoredBeacons(existing.beacons),
    areaSqm: existing.areaSqm,
    surveyPlanAreaSqm: existing.surveyPlanAreaSqm,
  }
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'land.boundary.set',
    actor: actorOf(ctx),
    target: parcelTarget(parcel),
    before: before ? auditState(before) : null,
    after: auditState({ ...d, systemLabel: d.system.label }),
    metadata: {
      entityId: parcel.entityId,
      version,
      replaced: existing !== null,
      fromAdd: options.fromAdd,
      beaconCount: d.beacons.length,
      areaSqm: d.areaSqm,
      systemLabel: d.system.label,
      // The exact parameters the ring was worked out with (a correction is a new version).
      coordinateSystemId: d.system.id,
      coordinateSystemVersion: d.system.version,
      ...(existing && {
        wasBeaconCount: existing.beacons.length,
        wasAreaSqm: existing.areaSqm,
        wasCoordinateSystemId: existing.system.id,
        wasCoordinateSystemVersion: existing.system.version,
      }),
    },
  })
  return d
}

/** The overlaps of a boundary saved from Add parcel, read after commit. */
export async function overlapsOfNew(
  ctx: ServiceContext,
  parcelId: string,
  d: Derived,
): Promise<OverlapResult> {
  return findOverlaps(ctx.db, ctx, subjectOf(parcelId, d))
}

/** The parcel's boundary with its overlaps, or null. NOT_FOUND outside the viewer's companies. */
export async function getBoundary(
  ctx: ServiceContext,
  parcelId: string,
): Promise<ParcelBoundary | null> {
  const parcel = await loadParcel(ctx.db, ctx, parcelId)
  const boundary = await loadBoundary(ctx.db, ctx.organizationId, parcel.id)
  if (!boundary) return null
  const overlaps = await findOverlaps(ctx.db, ctx, subjectOfRecord(boundary))
  return toParcelBoundary(boundary, parcel, overlaps)
}

/** Edit boundary's Save: adds or replaces it; overlaps come back as a warning, never a block. */
export async function setBoundary(ctx: ServiceContext, input: SetInput): Promise<ParcelBoundary> {
  await ctx.db.transaction(async (tx) => {
    const parcel = await loadParcel(tx, ctx, input.parcelId, { lock: true })
    assertWritable(parcel)
    await writeBoundary(tx, ctx, parcel, input.boundary, {
      expectedVersion: input.expectedVersion,
      fromAdd: false,
    })
  })
  const saved = await getBoundary(ctx, input.parcelId)
  // Only a parcel this person can see was written; it can't vanish between commit and read.
  if (!saved) throw notFound()
  return saved
}

/** Remove boundary: a correction, not an archive. The full before stays in the audit trail. */
export async function removeBoundary(ctx: ServiceContext, input: RemoveInput): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const parcel = await loadParcel(tx, ctx, input.parcelId, { lock: true })
    assertWritable(parcel)
    const existing = await loadBoundary(tx, ctx.organizationId, parcel.id, { lock: true })
    if (!existing || parcel.boundaryVersion !== input.expectedVersion) {
      return staleBoundary(tx, ctx, parcel.id)
    }
    await tx
      .delete(parcelBoundaries)
      .where(
        and(
          eq(parcelBoundaries.organizationId, ctx.organizationId),
          eq(parcelBoundaries.id, existing.id),
        ),
      )
    const version = await bumpBoundaryVersion(tx, ctx, parcel)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'land.boundary.removed',
      actor: actorOf(ctx),
      target: parcelTarget(parcel),
      before: auditState({
        systemLabel: existing.system.label,
        beacons: fromStoredBeacons(existing.beacons),
        areaSqm: existing.areaSqm,
        surveyPlanAreaSqm: existing.surveyPlanAreaSqm,
      }),
      metadata: {
        entityId: parcel.entityId,
        version,
        beaconCount: existing.beacons.length,
        areaSqm: existing.areaSqm,
        systemLabel: existing.system.label,
        coordinateSystemId: existing.system.id,
        coordinateSystemVersion: existing.system.version,
      },
    })
  })
}
