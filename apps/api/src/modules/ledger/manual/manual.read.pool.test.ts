import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { contextFor } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { saveDraft } from './draft'
import { draftInput, manualWorld } from './manual.test-world'
import { getDraft, listDrafts } from './read'

// The drafts reads on the real pool, committed, as production runs them: consistentRead opens a
// read-only repeatable-read transaction of its own (inside a test's transaction it would only be
// a savepoint, which hid a FOR SHARE that read-only refuses). A draft in `draft` status works out
// its problems, which reads the books; that read must not lock.

/** The world committed in one go, so the backfill tests running alongside never see it half-made. */
async function committedWorld() {
  const w = await db.transaction((tx) => manualWorld(tx))
  return { ...w, reader: await contextFor(db, w.aisha.user, w.org) }
}

describe('manual journal reads on the real pool', { timeout: 120_000 }, () => {
  it('reads a draft, its problems included, in a read-only transaction', async () => {
    const w = await committedWorld()
    const [first] = draftInput(w).lines
    if (!first) throw new Error('no line')
    // One line only: a draft with a problem to work out, so the books are read.
    const draft = await saveDraft(w.reader, draftInput(w, { lines: [first] }))
    const read = await getDraft(w.reader, draft.id)
    expect(read).toMatchObject({ id: draft.id, status: 'draft' })
    expect(read.problems.length).toBeGreaterThan(0)
    const listed = await listDrafts(w.reader, { entityId: w.victoria.id, page: 1, pageSize: 25 })
    expect(listed.items.map((r) => r.id)).toContain(draft.id)
    // And through the router, as the sheet calls it.
    const viaRouter = await clientAs(db, w.aisha.user).client.accounting.journals.drafts.get({
      id: draft.id,
    })
    expect(viaRouter.problems).toEqual(read.problems)
  })
})
