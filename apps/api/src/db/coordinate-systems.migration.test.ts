import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { and, count, eq, isNull, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { coordinateSystemDefaults, coordinateSystems, platformAuditEvents } from '@/db/schema'
import { SEEDED_COORDINATE_SYSTEMS, SEEDED_DEFAULTS, systemRow } from '@/test/coordinate-systems'
import { withRollback } from '@/test/db'

// Migration 0027 on a database with no drafts (the test database is migrated fresh, as
// production is): every code at version 1, verified from the EPSG registry, with the Lagos and
// FCT defaults. The draft path (a version 2 over a seeded draft, or a loud failure when its
// parameters differ) was checked by hand on throwaway databases: running it here would mean
// rewriting platform rows that parallel test files read.

const SOURCE = 'EPSG registry (epsg.io), checked 29 Nov 2026'
const VERIFIED_BY = "Public sources (EPSG), owner's decision 30 Nov 2026; not surveyor-reviewed"
const file = resolve(import.meta.dirname, '../../drizzle/0027_coordinate_systems_seed.sql')

const PARAMETERS = {
  code: coordinateSystems.code,
  version: coordinateSystems.version,
  label: coordinateSystems.label,
  epsg: coordinateSystems.epsg,
  proj4: coordinateSystems.proj4,
  transformation: coordinateSystems.transformation,
  accuracyM: coordinateSystems.accuracyM,
  useMinLng: coordinateSystems.useMinLng,
  useMinLat: coordinateSystems.useMinLat,
  useMaxLng: coordinateSystems.useMaxLng,
  useMaxLat: coordinateSystems.useMaxLat,
  note: coordinateSystems.note,
  source: coordinateSystems.source,
  verifiedBy: coordinateSystems.verifiedBy,
  verifiedAt: coordinateSystems.verifiedAt,
  offered: coordinateSystems.offered,
}

async function snapshot(tx: DbOrTx) {
  const [systems] = await tx.select({ n: count() }).from(coordinateSystems)
  const [defaults] = await tx.select({ n: count() }).from(coordinateSystemDefaults)
  const [events] = await tx
    .select({ n: count() })
    .from(platformAuditEvents)
    .where(eq(platformAuditEvents.action, 'coordinate_systems.seeded'))
  return { systems: systems?.n, defaults: defaults?.n, events: events?.n }
}

describe('migration 0027_coordinate_systems_seed', () => {
  it('seeds the eight systems as the test mirror has them, verified from public sources', () =>
    withRollback(async (tx) => {
      const rows = await tx
        .select(PARAMETERS)
        .from(coordinateSystems)
        .where(eq(coordinateSystems.source, SOURCE))
        .orderBy(coordinateSystems.code)
      const expected = Object.values(SEEDED_COORDINATE_SYSTEMS)
        .map((s) => ({
          ...systemRow(s),
          source: SOURCE,
          verifiedBy: VERIFIED_BY,
          verifiedAt: '2026-11-30',
        }))
        .sort((a, b) => a.code.localeCompare(b.code))
      expect(rows).toEqual(expected)
    }))

  it('opens the Lagos and FCT defaults from 30 Nov 2026 and records one platform event', () =>
    withRollback(async (tx) => {
      const defaults = await tx
        .select({
          state: coordinateSystemDefaults.state,
          code: coordinateSystemDefaults.coordinateSystemCode,
          effectiveFrom: coordinateSystemDefaults.effectiveFrom,
          verifiedAt: coordinateSystemDefaults.verifiedAt,
        })
        .from(coordinateSystemDefaults)
        .where(
          and(
            eq(coordinateSystemDefaults.source, SOURCE),
            isNull(coordinateSystemDefaults.effectiveTo),
          ),
        )
      expect(defaults).toEqual(
        expect.arrayContaining(
          SEEDED_DEFAULTS.map((d) => ({
            state: d.state,
            code: d.code,
            effectiveFrom: '2026-11-30',
            verifiedAt: '2026-11-30',
          })),
        ),
      )
      expect((await snapshot(tx)).events).toBe(1)
    }))

  it('changes nothing when run again', () =>
    withRollback(async (tx) => {
      const before = await snapshot(tx)
      await tx.execute(sql.raw(readFileSync(file, 'utf8')))
      expect(await snapshot(tx)).toEqual(before)
    }))
})
