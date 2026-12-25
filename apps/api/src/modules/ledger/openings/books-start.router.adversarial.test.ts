import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { booksSettings, postingLinks } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { startCatchUp } from '../seam'
import { BEFORE, booksWorld } from './books-start.test-world'

// Books start through the real router (Finance slice 3 plan §6 "Try again", §7): a sole owner's
// send runs the approval and starts the catch-up behind the response; Try again pressed several
// times shares one runner per company and never posts a record twice; the role gates stand in
// front of both.

const T = { timeout: 120_000 }

/** A sale of C-01 (the 4-bed price) with a receipt today. */
async function paidC(w: Awaited<ReturnType<typeof booksWorld>>, amount: string) {
  const sub = await w.offer('C-01', w.adaeze.id, { listPrice: '98000000.00' })
  await w.record(w.tunde.user, sub, amount)
}

const booksRow = async (w: Awaited<ReturnType<typeof booksWorld>>) =>
  (
    await w.tx
      .select()
      .from(booksSettings)
      .where(
        and(eq(booksSettings.organizationId, w.org.id), eq(booksSettings.entityId, w.victoria.id)),
      )
  )[0]

describe('starting through the router', T, () => {
  it('a sole owner’s send posts the opening entry and starts one catch-up that finishes with every record once', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.paidOn('A-02', '10000000.00', BEFORE)
      await w.paidOn('A-03', '5000000.00', TODAY)
      await paidC(w, '2000000.00')
      const c = clientAs(tx, w.org.owner).client
      await w.setStart(w.victoria.id)
      const round = await c.accounting.openings.get({ entityId: w.victoria.id })
      const withLine = await c.accounting.openings.setLine({
        entityId: w.victoria.id,
        version: round.version,
        line: { accountId: await w.wemaChild(), side: 'debit', amount: '10000000.00' },
      })
      const sent = await c.accounting.openings.send({
        entityId: w.victoria.id,
        version: withLine.version,
      })
      expect(sent.round.status).toBe('posted')
      expect(sent.notice).toMatch(/^Books started for /)
      // The runner is on the app's pool in the app; here it is this transaction. The same key
      // hands back the one in flight.
      await startCatchUp(tx, w.org.id, w.victoria.id)
      const row = await booksRow(w)
      expect(row?.catchUpFinishedAt).not.toBeNull()
      expect(row).toMatchObject({ catchUpTotal: 2, catchUpDone: 2 })
      const posted = await tx
        .select({ id: postingLinks.sourceId })
        .from(postingLinks)
        .where(
          and(
            eq(postingLinks.organizationId, w.org.id),
            eq(postingLinks.sourceType, 'receipt'),
            eq(postingLinks.outcome, 'posted'),
          ),
        )
      expect(posted).toHaveLength(2)
    }))

  it('Try again pressed three times at once shares one runner and posts each record once', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.paidOn('A-03', '5000000.00', TODAY)
      await paidC(w, '2000000.00')
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.wemaChild(), side: 'debit', amount: '1000.00' },
      ])
      await w.balance(w.victoria.id)
      const sent = await w.send(w.victoria.id)
      // Approved, with the runner never started: as if the process died right after the commit.
      await w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve')
      expect((await booksRow(w))?.catchUpFinishedAt).toBeNull()
      const c = clientAs(tx, w.tunde.user).client
      const presses = await Promise.all([
        c.accounting.books.resumeCatchUp({ entityId: w.victoria.id }),
        c.accounting.books.resumeCatchUp({ entityId: w.victoria.id }),
        c.accounting.books.resumeCatchUp({ entityId: w.victoria.id }),
      ])
      for (const row of presses) expect(row.state).toBe('started')
      const first = startCatchUp(tx, w.org.id, w.victoria.id)
      expect(startCatchUp(tx, w.org.id, w.victoria.id)).toBe(first)
      await first
      const row = await booksRow(w)
      expect(row).toMatchObject({ catchUpTotal: 2, catchUpDone: 2 })
      expect(row?.catchUpFinishedAt).not.toBeNull()
      const links = await tx
        .select({ id: postingLinks.sourceId })
        .from(postingLinks)
        .where(
          and(eq(postingLinks.organizationId, w.org.id), eq(postingLinks.sourceType, 'receipt')),
        )
      expect(new Set(links.map((l) => l.id)).size).toBe(links.length)
    }))

  it('turns Try again away from a viewer and from a member limited to projects, starting nothing', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.startVictoria()
      const viewer = await createMember(tx, w.org, { role: 'viewer' })
      const halima = await createMember(tx, w.org, { role: 'finance', projectIds: [w.pv.id] })
      await expect(
        clientAs(tx, viewer.user).client.accounting.books.resumeCatchUp({
          entityId: w.victoria.id,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(
        clientAs(tx, halima.user).client.accounting.books.resumeCatchUp({
          entityId: w.victoria.id,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'company_level_required' } })
    }))
})
