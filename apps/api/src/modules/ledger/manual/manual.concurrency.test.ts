import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { cancelRequest } from '@/approvals/engine'
import { db } from '@/db/client'
import { approvalRequests, journalDrafts } from '@/db/schema'
import { contextFor } from '@/test/factories'
import { saveDraft } from './draft'
import { approve, draftInput, manualWorld, postedEntry, sendInput } from './manual.test-world'
import { sendDraft } from './send'

// Manual journals under real commits on separate pool connections (Finance slice 5 plan §9):
// two approvals at once, a double send, two saves at one version, a create retried while the
// first is still in flight, and approve racing cancel.

/**
 * The test world committed in one go: whole-database tests running alongside (the rule
 * backfills) must never see an organization before its default rules.
 */
async function committedWorld() {
  const w = await db.transaction((tx) => manualWorld(tx))
  const as = (user: (typeof w.aisha)['user']) => contextFor(db, user, w.org)
  const ctx = {
    aisha: await as(w.aisha.user),
    musa: await as(w.musa.user),
    owner: await as(w.org.owner),
    bola: await as(w.bola.user),
  }
  return { ...w, ctx }
}

const drafts = (orgId: string) =>
  db.select().from(journalDrafts).where(eq(journalDrafts.organizationId, orgId))

const pending = (orgId: string) =>
  db
    .select({ id: approvalRequests.id })
    .from(approvalRequests)
    .where(and(eq(approvalRequests.organizationId, orgId), eq(approvalRequests.status, 'pending')))

const winners = (results: PromiseSettledResult<unknown>[]) =>
  results.filter((r) => r.status === 'fulfilled').length

const reasons = (results: PromiseSettledResult<unknown>[]) =>
  results.flatMap((r) =>
    r.status === 'rejected' ? [(r.reason as { data?: { reason?: string } }).data?.reason] : [],
  )

async function send(w: Awaited<ReturnType<typeof committedWorld>>) {
  const sent = await sendDraft(w.ctx.aisha, sendInput(w))
  return { id: sent.draft.id, requestId: sent.draft.waiting?.requestId ?? '' }
}

describe('manual journals: at the same moment', { timeout: 120_000 }, () => {
  it('posts one entry when two approvers press Approve together', async () => {
    const w = await committedWorld()
    const { id, requestId } = await send(w)
    const results = await Promise.allSettled([
      approve(w.ctx.owner, requestId),
      approve(w.ctx.musa, requestId),
    ])
    expect(winners(results)).toBe(1)
    expect(await postedEntry(db, w.org.id, id)).toHaveLength(1)
  })

  it('gives two journals approved together consecutive numbers', async () => {
    const w = await committedWorld()
    const first = await send(w)
    const second = await send(w)
    const results = await Promise.allSettled([
      approve(w.ctx.owner, first.requestId),
      approve(w.ctx.musa, second.requestId),
    ])
    expect(winners(results)).toBe(2)
    const [a] = await postedEntry(db, w.org.id, first.id)
    const [b] = await postedEntry(db, w.org.id, second.id)
    expect(Math.abs((a?.number ?? 0) - (b?.number ?? 0))).toBe(1)
  })

  it('makes one request when a saved draft is sent twice together', async () => {
    const w = await committedWorld()
    const draft = await saveDraft(w.ctx.aisha, draftInput(w))
    const input = { ...sendInput(w), id: draft.id, version: draft.version }
    const results = await Promise.allSettled([
      sendDraft(w.ctx.aisha, input),
      sendDraft(w.ctx.aisha, input),
    ])
    expect(winners(results)).toBe(1)
    expect(['draft_sent', 'stale']).toContain(reasons(results)[0])
    expect(await pending(w.org.id)).toHaveLength(1)
  })

  it('makes one draft and one request when a new journal is double-sent', async () => {
    const w = await committedWorld()
    const input = sendInput(w, { clientKey: randomUUID() })
    const results = await Promise.allSettled([
      sendDraft(w.ctx.aisha, input),
      sendDraft(w.ctx.aisha, input),
    ])
    // The second waits on the first's lock, then finds it sent: a send retried after it landed
    // gets the same draft and the waiting notice again, never a second request.
    expect(winners(results)).toBe(2)
    const ids = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value.draft.id] : []))
    expect(new Set(ids).size).toBe(1)
    for (const r of results) {
      if (r.status === 'fulfilled') expect(r.value.notice).toMatch(/^Sent to .+ for approval$/)
    }
    expect(await drafts(w.org.id)).toHaveLength(1)
    expect(await pending(w.org.id)).toHaveLength(1)
  })

  it('returns the one draft to two creates with the same client key', async () => {
    const w = await committedWorld()
    const input = draftInput(w)
    const [a, b] = await Promise.all([saveDraft(w.ctx.aisha, input), saveDraft(w.ctx.aisha, input)])
    expect(a.id).toBe(b.id)
    expect([a.lines.length, b.lines.length]).toEqual([2, 2])
    expect(await drafts(w.org.id)).toHaveLength(1)
  })

  it('lets one of two saves at the same version win and tells the other it is stale', async () => {
    const w = await committedWorld()
    const draft = await saveDraft(w.ctx.aisha, draftInput(w))
    const results = await Promise.allSettled([
      saveDraft(w.ctx.aisha, { ...draftInput(w), id: draft.id, version: draft.version }),
      saveDraft(w.ctx.musa, { ...draftInput(w), id: draft.id, version: draft.version }),
    ])
    expect(winners(results)).toBe(1)
    expect(reasons(results)).toEqual(['stale'])
  })

  it('ends approve-against-cancel either posted or a draft again, never both', async () => {
    const w = await committedWorld()
    const { id, requestId } = await send(w)
    const results = await Promise.allSettled([
      approve(w.ctx.owner, requestId),
      cancelRequest(w.ctx.aisha, requestId),
    ])
    expect(winners(results)).toBe(1)
    const entries = await postedEntry(db, w.org.id, id)
    const status = await db.execute<{ status: string }>(
      sql`select status::text from journal_drafts where id = ${id}`,
    )
    expect(status.rows[0]?.status).toBe(entries.length ? 'posted' : 'draft')
  })
})
