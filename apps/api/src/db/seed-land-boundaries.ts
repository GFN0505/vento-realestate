import { boundaryInput } from '@vento/shared'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { setBoundary } from '@/modules/land/boundaries.service'
import { beaconsAround } from '@/modules/land/geo/reproject'
import type { DbOrTx } from './client'
import { seedDraftCoordinateSystems } from './coordinate-systems-draft'
import { coordinateSystems, parcelBoundaries } from './schema'
import type { LandSeedInput } from './seed-land'
import { LAND_BOUNDARIES } from './seed-land-data'
import { contextOf } from './seed-land-encumbrances'

// The golden thread's boundaries (slice 3 plan §9), written by Ngozi through the real
// setBoundary, so the derived columns and the audit are exactly what the app writes. Until a
// surveyor confirms the coordinate systems (gate G1) the drafts are seeded first; the confirmed
// rows from 0027 win when present. Safe to run again: a parcel with a boundary is left alone.

type Seeded = { reference: number; id: string; name: string }

async function newestOffered(tx: DbOrTx, code: string) {
  const [row] = await tx
    .select({ id: coordinateSystems.id, proj4: coordinateSystems.proj4 })
    .from(coordinateSystems)
    .where(and(eq(coordinateSystems.code, code), eq(coordinateSystems.offered, true)))
    .orderBy(desc(coordinateSystems.version))
    .limit(1)
  if (!row) throw new Error(`Seed coordinate system ${code} is not offered`)
  return row
}

export async function seedLandBoundaries(
  tx: DbOrTx,
  input: LandSeedInput,
  seeded: readonly Seeded[],
): Promise<void> {
  await seedDraftCoordinateSystems(tx)
  const ids = seeded.map((p) => p.id)
  const done = new Set(
    ids.length === 0
      ? []
      : (
          await tx
            .select({ parcelId: parcelBoundaries.parcelId })
            .from(parcelBoundaries)
            .where(
              and(
                eq(parcelBoundaries.organizationId, input.organizationId),
                inArray(parcelBoundaries.parcelId, ids),
              ),
            )
        ).map((r) => r.parcelId),
  )
  const ngozi = await contextOf(tx, input, input.officer)
  for (const spec of LAND_BOUNDARIES) {
    const parcel = seeded.find((p) => p.reference === spec.reference)
    if (!parcel || done.has(parcel.id)) continue
    const system = await newestOffered(tx, spec.system)
    const beacons = beaconsAround(
      system.proj4,
      spec.centre,
      spec.beacons.map((b) => b.offset),
      spec.beacons.map((b) => b.label),
    )
    await setBoundary(ngozi, {
      parcelId: parcel.id,
      expectedVersion: 0,
      boundary: boundaryInput.parse({
        coordinateSystemId: system.id,
        beacons,
        surveyPlanArea: { value: spec.surveyPlanHa, unit: 'ha' },
      }),
    })
  }
}
