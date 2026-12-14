import type { ApplicationDeclineReason } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import { db } from '@/db/client'
import { buyerProfiles, files, salesApplications } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { createRateLimiter } from '@/lib/rate-limit'
import { ADAEZE, formOf } from '@/public/application.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { contextFor } from '@/test/factories'
import { acceptApplication } from './accept'
import { applicationsWorld } from './applications.test-world'
import { declineApplication } from './decline'

// Real commits on separate pool connections (plan §12 "accept versus decline at once"): both
// lock the application after its project, so one decides it and the other is told it changed.
// Whoever wins, kept/ holds a copy only if the Accept committed (decision 0047).

const RACES = { timeout: 30_000 }

async function race(reason: ApplicationDeclineReason, tag: string) {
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
  const name = `Tobi Raceway ${tag}`
  const posted = await app.request(`/apply/${sent.url.split('/apply/')[1]}`, {
    method: 'POST',
    // Committed for real: a name, phone and email no other test looks for.
    body: formOf({
      fields: {
        ...ADAEZE,
        name,
        declarationName: name,
        phone: `7911 00041${tag}`,
        email: `tobi.raceway.${tag}@example.com`,
      },
    }),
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
      reason,
      note: null,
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
  // kept/: one copy with its row if the Accept won, nothing at all if the Decline did.
  const rows = await db
    .select({ key: files.objectKey })
    .from(files)
    .where(eq(files.organizationId, w.org.id))
  const kept = storage.keysUnder('kept/')
  expect(kept).toHaveLength(after?.status === 'accepted' ? 1 : 0)
  expect(kept.filter((k) => !rows.some((r) => r.key === k))).toEqual([])
  // Tidy what the files sweep would remove (released application files), so the sweep's tests,
  // which run beside this one, don't find this organization's committed rows.
  await db
    .delete(files)
    .where(
      and(
        eq(files.organizationId, w.org.id),
        eq(files.purpose, 'application_document'),
        eq(files.status, 'deleting'),
      ),
    )
}

describe('Accept and Decline at once', RACES, () => {
  it('one wins; the other is refused and writes nothing', () => race('not_a_fit', '1'))

  it('against Asked us to stop (erased at once): no kept copy unless the Accept won', () =>
    race('asked_to_stop', '2'))
})
