import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { salesContractVersions } from '@/db/schema'
import { clientAs } from '@/test/router-client'
import { contractsWorld } from './contracts.test-world'

// Real commits on separate pool connections (slice 6 plan §8): two uploads of one sale's contract
// at once queue on the subscription's lock, so they become v1 and v2, never two of one number.

describe('signed contracts under concurrent uploads', { timeout: 60_000 }, () => {
  it('two uploads at once become v1 and v2', async () => {
    const w = await db.transaction(async (tx) => {
      const world = await contractsWorld(tx)
      return { ...world, files: [await world.upload(), await world.upload(world.org.owner)] }
    })
    const as = (user: typeof w.grace.user) =>
      clientAs(db, user, { activeOrganizationId: w.org.id, storage: w.storage }).client
    const [a, b] = w.files
    const results = await Promise.all([
      as(w.grace.user).sales.contracts.add({ subscriptionId: w.sub, fileId: a ?? '' }),
      as(w.org.owner).sales.contracts.add({ subscriptionId: w.sub, fileId: b ?? '' }),
    ])
    expect(results.map((v) => v.versionNo).sort()).toEqual([1, 2])
    const rows = await db
      .select({ versionNo: salesContractVersions.versionNo })
      .from(salesContractVersions)
      .where(eq(salesContractVersions.subscriptionId, w.sub))
    expect(rows.map((r) => r.versionNo).sort()).toEqual([1, 2])
  })
})
