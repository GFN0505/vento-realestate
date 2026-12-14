import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import { db } from '@/db/client'
import { buyerProfiles, salesApplications } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { createRateLimiter } from '@/lib/rate-limit'
import { formOf } from '@/public/application.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { contextFor } from '@/test/factories'
import { acceptApplication } from './accept'
import { applicationsWorld } from './applications.test-world'
import { declineApplication } from './decline'

// Real commits on separate pool connections (plan §12 "accept versus decline at once"): both
// lock the application after its project, so one decides it and the other is told it changed.

const RACES = { timeout: 30_000 }

describe('Accept and Decline at once', RACES, () => {
  it('one wins; the other is refused and writes nothing', async () => {
    const { w, sent } = await db.transaction(async (tx) => {
      const world = await applicationsWorld(tx)
      return { w: world, sent: await world.send() }
    })
    const storage = createMemoryStorage()
    const app = createApp({
      db,
      auth: {} as Auth,
      mailer: createMemoryTransport(),
      storage,
      rateLimiter: createRateLimiter(false),
    })
    const posted = await app.request(`/apply/${sent.url.split('/apply/')[1]}`, {
      method: 'POST',
      body: formOf({}),
      headers: { accept: 'application/json' },
    })
    expect(posted.status).toBe(200)
    const [row] = await db
      .select({ version: salesApplications.version })
      .from(salesApplications)
      .where(eq(salesApplications.id, sent.application.id))
    const expectedVersion = row?.version ?? 0
    const grace = await contextFor(db, w.grace.user, w.org, storage)
    const olumide = await contextFor(db, w.olumide.user, w.org, storage)
    const results = await Promise.allSettled([
      acceptApplication(grace, { id: sent.application.id, expectedVersion, as: { mode: 'new' } }),
      declineApplication(olumide, {
        id: sent.application.id,
        expectedVersion,
        reason: 'not_a_fit',
      }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.find((r) => r.status === 'rejected')
    expect(lost?.status === 'rejected' && lost.reason).toMatchObject({
      code: 'CONFLICT',
      data: { reason: expect.stringMatching(/^(stale|not_submitted)$/) },
    })
    const [after] = await db
      .select({ status: salesApplications.status, contactId: salesApplications.contactId })
      .from(salesApplications)
      .where(eq(salesApplications.id, sent.application.id))
    const buyers = await db
      .select({ id: buyerProfiles.contactId })
      .from(buyerProfiles)
      .where(eq(buyerProfiles.organizationId, w.org.id))
    // Accepted: one buyer, the one it names. Declined: no buyer at all.
    expect(buyers.map((b) => b.id)).toEqual(after?.contactId ? [after.contactId] : [])
    expect(['accepted', 'declined']).toContain(after?.status)
  })
})
