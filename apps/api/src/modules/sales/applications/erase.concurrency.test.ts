import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { salesApplications } from '@/db/schema'
import { applicationsWorld } from './applications.test-world'
import { eraseDueApplications } from './erase'
import { withdrawApplication } from './send.service'

// The erasure sweep skips a row someone holds (SKIP LOCKED): real commits on separate
// connections. The link is this test's own, withdrawn 104 days ago.

const DAY = 24 * 60 * 60 * 1000

describe('the erasure sweep and a row someone holds', { timeout: 30_000 }, () => {
  it('skips it, and erases it on a later run', async () => {
    const sentAt = new Date(Date.now() - 110 * DAY)
    const id = await db.transaction(async (tx) => {
      const w = await applicationsWorld(tx)
      const sent = await w.send({ name: 'Held Lock Prospect', at: sentAt })
      await withdrawApplication(w.graceCtx, sent.application.id, sentAt)
      return sent.application.id
    })
    const at = eq(salesApplications.id, id)
    const prefill = async () =>
      (
        await db.select({ name: salesApplications.prefillName }).from(salesApplications).where(at)
      )[0]?.name
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let taken = () => {}
    const locked = new Promise<void>((resolve) => {
      taken = resolve
    })
    const holder = db.transaction(async (tx) => {
      await tx.select({ id: salesApplications.id }).from(salesApplications).where(at).for('update')
      taken()
      await held
    })
    await locked
    await eraseDueApplications(db, new Date())
    expect(await prefill()).toBe('Held Lock Prospect')
    release()
    await holder
    // Another file's sweep (rolled back) may hold it a moment: a few runs at most.
    for (let n = 0; n < 5 && (await prefill()) !== null; n++) {
      await eraseDueApplications(db, new Date())
    }
    expect(await prefill()).toBeNull()
  })
})
