import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { importJobRows, importJobs } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createImportJob, createOrganization, createProject } from '@/test/factories'
import { assertImportAvailable, discardJobs, discardUnused, sweepImports } from './import-jobs'

// The kind-neutral job helpers (decision 0033): the 24-hour and 7-day boundaries, per
// organization and across them. All instants are fixed.

const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOW = new Date('2026-12-01T09:00:00Z')

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const project = await createProject(tx, org, { status: 'in_construction' })
  return { org, project }
}

const at = (tx: DbOrTx, id: string, when: Date) =>
  tx.update(importJobs).set({ updatedAt: when }).where(eq(importJobs.id, id))

const statusOf = async (tx: DbOrTx, id: string) =>
  (await tx.select().from(importJobs).where(eq(importJobs.id, id)))[0]?.status

describe('discarding unused staged jobs', () => {
  it('keeps a job used exactly 24 hours ago and discards one used a millisecond earlier', () =>
    withRollback(async (tx) => {
      const { org, project } = await world(tx)
      const edge = await createImportJob(tx, org, project)
      const stale = await createImportJob(tx, org, project)
      await at(tx, edge.id, new Date(NOW.getTime() - 24 * HOUR))
      await at(tx, stale.id, new Date(NOW.getTime() - 24 * HOUR - 1))
      expect(await discardUnused(tx, NOW, org.id)).toBe(1)
      expect(await statusOf(tx, edge.id)).toBe('staged')
      expect(await statusOf(tx, stale.id)).toBe('discarded')
    }))

  it('deletes the rows of what it discards and none of the others’', () =>
    withRollback(async (tx) => {
      const { org, project } = await world(tx)
      const stale = await createImportJob(tx, org, project)
      const fresh = await createImportJob(tx, org, project)
      await at(tx, stale.id, new Date(NOW.getTime() - 2 * DAY))
      await discardUnused(tx, NOW, org.id)
      expect(
        await tx.select().from(importJobRows).where(eq(importJobRows.jobId, stale.id)),
      ).toEqual([])
      expect(
        await tx.select().from(importJobRows).where(eq(importJobRows.jobId, fresh.id)),
      ).toHaveLength(2)
    }))

  it('limits itself to one organization when given one, and sweeps all when not', () =>
    withRollback(async (tx) => {
      const mine = await world(tx)
      const theirs = await world(tx)
      const a = await createImportJob(tx, mine.org, mine.project)
      const b = await createImportJob(tx, theirs.org, theirs.project)
      for (const j of [a, b]) await at(tx, j.id, new Date(NOW.getTime() - 2 * DAY))
      await discardUnused(tx, NOW, mine.org.id)
      expect(await statusOf(tx, a.id)).toBe('discarded')
      expect(await statusOf(tx, b.id)).toBe('staged')
      await discardUnused(tx, NOW)
      expect(await statusOf(tx, b.id)).toBe('discarded')
    }))

  it('never touches an imported job however long ago it was used', () =>
    withRollback(async (tx) => {
      const { org, project } = await world(tx)
      const done = await createImportJob(tx, org, project, { status: 'imported' })
      await at(tx, done.id, new Date(NOW.getTime() - 90 * DAY))
      expect(await discardUnused(tx, NOW, org.id)).toBe(0)
      expect(await statusOf(tx, done.id)).toBe('imported')
      expect(
        await tx.select().from(importJobRows).where(eq(importJobRows.jobId, done.id)),
      ).toHaveLength(2)
    }))

  it('discards a job once: a second call changes nothing and the first time stands', () =>
    withRollback(async (tx) => {
      const { org, project } = await world(tx)
      const job = await createImportJob(tx, org, project)
      expect(await discardJobs(tx, org.id, [job.id], NOW)).toBe(1)
      expect(await discardJobs(tx, org.id, [job.id], new Date(NOW.getTime() + DAY))).toBe(0)
      expect(await discardJobs(tx, org.id, [], NOW)).toBe(0)
      const [row] = await tx.select().from(importJobs).where(eq(importJobs.id, job.id))
      expect(row?.discardedAt?.toISOString()).toBe(NOW.toISOString())
    }))
})

describe('the daily sweep', () => {
  it('deletes discarded jobs after 7 days, not on the 7th day, and keeps imported ones with their rows', () =>
    withRollback(async (tx) => {
      const { org, project } = await world(tx)
      const edge = await createImportJob(tx, org, project)
      const old = await createImportJob(tx, org, project)
      const kept = await createImportJob(tx, org, project, { status: 'imported' })
      await discardJobs(tx, org.id, [edge.id], new Date(NOW.getTime() - 7 * DAY))
      await discardJobs(tx, org.id, [old.id], new Date(NOW.getTime() - 7 * DAY - 1))
      const swept = await sweepImports(tx, NOW)
      expect(swept.deleted).toBeGreaterThanOrEqual(1)
      expect(await statusOf(tx, old.id)).toBeUndefined()
      expect(await statusOf(tx, edge.id)).toBe('discarded')
      expect(await statusOf(tx, kept.id)).toBe('imported')
      expect(
        await tx.select().from(importJobRows).where(eq(importJobRows.jobId, kept.id)),
      ).toHaveLength(2)
    }))

  it('discards a stale staged job and reports counts, and a second sweep finds nothing new', () =>
    withRollback(async (tx) => {
      const { org, project } = await world(tx)
      const stale = await createImportJob(tx, org, project)
      await at(tx, stale.id, new Date(NOW.getTime() - 25 * HOUR))
      const first = await sweepImports(tx, NOW)
      expect(first.discarded).toBeGreaterThanOrEqual(1)
      expect(await statusOf(tx, stale.id)).toBe('discarded')
      const second = await sweepImports(tx, NOW)
      expect(second.discarded).toBe(0)
      expect(await statusOf(tx, stale.id)).toBe('discarded')
    }))
})

describe('availability', () => {
  it('answers NOT_FOUND without the Excel import feature and passes with it', () => {
    const features = (on: boolean) => ({ has: (key: string) => on && key === 'platform.import' })
    expect(() =>
      assertImportAvailable({ features: features(false) } as Parameters<
        typeof assertImportAvailable
      >[0]),
    ).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }))
    expect(() =>
      assertImportAvailable({ features: features(true) } as Parameters<
        typeof assertImportAvailable
      >[0]),
    ).not.toThrow()
  })
})
