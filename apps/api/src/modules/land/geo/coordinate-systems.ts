import { type CoordinateSystemOption, type MapSetup, nigerianState } from '@vento/shared'
import { and, desc, eq, gt, isNotNull, isNull, lte, or, type SQL } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { coordinateSystemDefaults, coordinateSystems } from '@/db/schema'
import { env } from '@/env'
import { badRequest } from '@/lib/errors'

// Coordinate systems are platform configuration (decision 0015): read at run time, the same for
// every organization. The picker offers the newest offered version of each code; a state's
// default is the row effective on the day, pointing at a code.

export type CoordinateSystemRow = typeof coordinateSystems.$inferSelect

export type SystemOptions = {
  /**
   * Only systems a surveyor has confirmed (`verified_at` set). Always in production, so a draft
   * row that slipped into a production database is never listed or used (gate G1).
   */
  requireVerified?: boolean
}

const verifiedOnly = (options: SystemOptions): boolean =>
  options.requireVerified ?? env.NODE_ENV === 'production'

/** Offered (and, in production, verified): what the picker lists and new boundaries may use. */
function usable(options: SystemOptions): SQL {
  return and(
    eq(coordinateSystems.offered, true),
    verifiedOnly(options) ? isNotNull(coordinateSystems.verifiedAt) : undefined,
  ) as SQL
}

/** Offered systems, the newest offered version of each code, in label order. */
export async function offeredSystems(
  db: DbOrTx,
  options: SystemOptions = {},
): Promise<CoordinateSystemRow[]> {
  const rows = await db
    .selectDistinctOn([coordinateSystems.code])
    .from(coordinateSystems)
    .where(usable(options))
    .orderBy(coordinateSystems.code, desc(coordinateSystems.version))
  return rows.sort((a, b) => a.label.localeCompare(b.label, 'en'))
}

export function toOption(row: CoordinateSystemRow): CoordinateSystemOption {
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    epsg: row.epsg,
    note: row.note,
    accuracyM: row.accuracyM,
  }
}

/**
 * Each state's default on `date` ("2026-11-29", Lagos), as the offered system it names. A state
 * whose code isn't offered any more has none: the picker then starts empty.
 */
export async function defaultsOn(
  db: DbOrTx,
  date: string,
  offered: readonly CoordinateSystemRow[],
): Promise<MapSetup['defaults']> {
  const rows = await db
    .select({
      state: coordinateSystemDefaults.state,
      code: coordinateSystemDefaults.coordinateSystemCode,
    })
    .from(coordinateSystemDefaults)
    .where(
      and(
        lte(coordinateSystemDefaults.effectiveFrom, date),
        or(
          isNull(coordinateSystemDefaults.effectiveTo),
          gt(coordinateSystemDefaults.effectiveTo, date),
        ),
      ),
    )
    .orderBy(coordinateSystemDefaults.state, desc(coordinateSystemDefaults.effectiveFrom))
  const byCode = new Map(offered.map((s) => [s.code, s.id]))
  const defaults: MapSetup['defaults'] = {}
  for (const row of rows) {
    const state = nigerianState.safeParse(row.state)
    const systemId = byCode.get(row.code)
    // Ordered newest first: an overlap of two rows on one day keeps the later one.
    if (state.success && systemId && !(state.data in defaults)) defaults[state.data] = systemId
  }
  return defaults
}

export const unknownSystem = () =>
  badRequest('coordinate_system_unknown', 'Choose a coordinate system from the list.')

const withdrawnSystem = (label: string) =>
  badRequest(
    'coordinate_system_unknown',
    `${label} is no longer offered. Choose another coordinate system.`,
  )

/**
 * The system a new or replaced boundary is saved in: the newest offered version of the chosen
 * system's code. A sheet opened before a correction sends the old version; the beacons are on
 * the same survey grid, so they move to the corrected parameters here rather than being refused.
 * An id that isn't a coordinate system, or a code no longer offered, is BAD_REQUEST.
 */
export async function systemForNewBoundary(
  db: DbOrTx,
  systemId: string,
  options: SystemOptions = {},
): Promise<CoordinateSystemRow> {
  const [chosen] = await db
    .select({ code: coordinateSystems.code, label: coordinateSystems.label })
    .from(coordinateSystems)
    .where(eq(coordinateSystems.id, systemId))
  if (!chosen) throw unknownSystem()
  const [newest] = await db
    .select()
    .from(coordinateSystems)
    .where(and(eq(coordinateSystems.code, chosen.code), usable(options)))
    .orderBy(desc(coordinateSystems.version))
    .limit(1)
  if (!newest) throw withdrawnSystem(chosen.label)
  return newest
}
