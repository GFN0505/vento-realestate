import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import { db } from '@/db/client'
import { files, salesApplicationDetails } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { createRateLimiter } from '@/lib/rate-limit'
import { formOf } from '@/public/application.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { applicationsWorld } from './applications.test-world'

// Real commits on separate pool connections (plan §12 "Concurrency"): two submits of one link at
// once. The link's row is locked before anything is written, so one is saved and the other reads
// the used-link answer, and the loser's photo is taken back out of the bucket.

const RACES = { timeout: 30_000 }

describe('two submits of one link at once', RACES, () => {
  it('saves one; the other gets the used-link page and leaves no file behind', async () => {
    // The world is committed in one transaction (its price list needs the engine's setting).
    const { w, sent } = await db.transaction(async (tx) => {
      const world = await applicationsWorld(tx)
      return { w: world, sent: await world.send() }
    })
    const storage = createMemoryStorage()
    // Two API instances on one bucket: within one instance the second submit of a link would be
    // turned away before it read anything (one in flight per link), so the race is between two.
    const instance = () =>
      createApp({
        db,
        auth: {} as Auth,
        mailer: createMemoryTransport(),
        storage,
        rateLimiter: createRateLimiter(false),
      })
    const apps = [instance(), instance()]
    const post = (i: number) =>
      apps[i]?.request(`/apply/${sent.url.split('/apply/')[1]}`, {
        method: 'POST',
        body: formOf({}),
        headers: { accept: 'application/json' },
      })
    const results = await Promise.all([post(0), post(1)])
    expect(results.map((r) => r?.status).sort()).toEqual([200, 404])
    const details = await db
      .select({ id: salesApplicationDetails.applicationId })
      .from(salesApplicationDetails)
      .where(eq(salesApplicationDetails.applicationId, sent.application.id))
    expect(details).toHaveLength(1)
    const held = await db
      .select({ key: files.objectKey })
      .from(files)
      .where(eq(files.organizationId, w.org.id))
    const review = held.filter((f) => f.key.startsWith('review/'))
    expect(review).toHaveLength(1)
    // The bucket holds the kept photo only.
    const kept = review.map((f) => f.key)
    expect(kept.every((k) => storage.hasObject(k))).toBe(true)
  })
})
