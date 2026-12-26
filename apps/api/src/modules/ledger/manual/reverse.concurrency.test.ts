import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { approvalRequests, journalEntries } from '@/db/schema'
import { contextFor } from '@/test/factories'
import { getEntry } from '../views/entry'
import { approve, manualWorld, postedJournal, reverseInput, sentJournal } from './manual.test-world'
import { reverseEntry } from './reverse'

// Reverse journal under real commits on separate pool connections (Finance slice 5 plan §9): two
// reversals asked for at once, two approvers approving one reversal together, and a reversal
// posting alongside another journal (one number each, none skipped).

/** The test world committed in one go, as manual.concurrency.test.ts does. */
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

const winners = (results: PromiseSettledResult<unknown>[]) =>
  results.filter((r) => r.status === 'fulfilled').length

const reasons = (results: PromiseSettledResult<unknown>[]) =>
  results.flatMap((r) =>
    r.status === 'rejected' ? [(r.reason as { data?: { reason?: string } }).data?.reason] : [],
  )

const reversals = (orgId: string, entryId: string) =>
  db
    .select({ id: journalEntries.id, number: journalEntries.number })
    .from(journalEntries)
    .where(
      and(eq(journalEntries.organizationId, orgId), eq(journalEntries.reversesEntryId, entryId)),
    )

async function waiting(w: Awaited<ReturnType<typeof committedWorld>>, entryId: string) {
  const id = (await getEntry(w.ctx.aisha, entryId)).reversal?.waitingRequestId
  if (!id) throw new Error('no reversal waiting')
  return id
}

describe('Reverse journal: at the same moment', { timeout: 120_000 }, () => {
  it('makes one request when two people ask to reverse a journal together', async () => {
    const w = await committedWorld()
    const posted = await postedJournal(w)
    const results = await Promise.allSettled([
      reverseEntry(w.ctx.aisha, reverseInput(posted.entryId)),
      reverseEntry(w.ctx.musa, reverseInput(posted.entryId, { reason: 'Wrong month' })),
    ])
    expect(winners(results)).toBe(1)
    expect(reasons(results)).toEqual(['reversal_waiting'])
    const pending = await db
      .select({ id: approvalRequests.id })
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.organizationId, w.org.id),
          eq(approvalRequests.subjectId, posted.entryId),
          eq(approvalRequests.status, 'pending'),
        ),
      )
    expect(pending).toHaveLength(1)
  })

  it('posts one reversal when two approvers press Approve together', async () => {
    const w = await committedWorld()
    const posted = await postedJournal(w)
    await reverseEntry(w.ctx.aisha, reverseInput(posted.entryId))
    const requestId = await waiting(w, posted.entryId)
    const results = await Promise.allSettled([
      approve(w.ctx.owner, requestId),
      approve(w.ctx.musa, requestId),
    ])
    expect(winners(results)).toBe(1)
    expect(await reversals(w.org.id, posted.entryId)).toHaveLength(1)
  })

  it('numbers a reversal and a journal approved together one after the other', async () => {
    const w = await committedWorld()
    const posted = await postedJournal(w)
    await reverseEntry(w.ctx.aisha, reverseInput(posted.entryId))
    const reversalRequest = await waiting(w, posted.entryId)
    const next = await sentJournal(w, { description: 'Second prepayment' })
    const results = await Promise.allSettled([
      approve(w.ctx.owner, reversalRequest),
      approve(w.ctx.musa, next.requestId),
    ])
    expect(winners(results)).toBe(2)
    const numbers = await db.execute<{ number: number }>(sql`
      select number from journal_entries
      where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
      order by number`)
    expect(numbers.rows.map((r) => r.number)).toEqual([1, 2, 3])
  })
})
