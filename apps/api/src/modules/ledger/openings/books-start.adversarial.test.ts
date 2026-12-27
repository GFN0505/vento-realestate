import { monthEndBefore, OPENINGS_CHANGED_MESSAGE, OPENINGS_LOCKED_MESSAGE } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { cancelForLeaver, cancelRequest, expireDue } from '@/approvals/engine'
import { approvalRequests, booksSettings, memberEntityLimits, openingBalances } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember } from '@/test/factories'
import { getBooks, updateBooks } from '../books-settings'
import { runCatchUp } from '../catch-up/run'
import { ledgerOf, saleBalance } from '../posting.test-world'
import { AFTER_S, BEFORE, type BooksWorld, booksWorld, S } from './books-start.test-world'
import { adjustOpenings, getOpenings } from './draft'
import { sendOpenings } from './send'

// Finance slice 3 PR 3, hunting past books-start.test.ts: who may approve, how a request ends
// (rejected, cancelled, expired) and what comes back, a request whose maker or whose books moved
// under it, adjustments (rounds 2 and 3) on the edges, and a live reversal landing between the
// send and the approval. Words come from 0068: figures that moved expire the request, the
// freeze lifts, nothing posts.

const T = { timeout: 120_000 }

const books = async (w: BooksWorld, entityId = w.victoria.id) =>
  (
    await w.tx
      .select()
      .from(booksSettings)
      .where(and(eq(booksSettings.organizationId, w.org.id), eq(booksSettings.entityId, entityId)))
  )[0]

const roundsOf = (w: BooksWorld, entityId = w.victoria.id) =>
  w.tx
    .select()
    .from(openingBalances)
    .where(
      and(eq(openingBalances.organizationId, w.org.id), eq(openingBalances.entityId, entityId)),
    )
    .orderBy(openingBalances.round)

const requestStatus = async (w: BooksWorld, id: string) =>
  (await w.tx.select().from(approvalRequests).where(eq(approvalRequests.id, id)))[0]?.status

/** A sale subscribed before the start, as an import or an older record would leave it. */
async function oldSale(w: BooksWorld) {
  const sub = await w.offer('C-01', w.adaeze.id, { listPrice: '98000000.00' })
  await w.tx.execute(sql`set local session_replication_role = replica`)
  await w.tx.execute(sql`update subscriptions set subscribed_on = ${BEFORE} where id = ${sub}`)
  await w.tx.execute(sql`set local session_replication_role = origin`)
  return sub
}

/** Victoria with Wema's balance typed, equity put on, and the round sent. */
async function sentRound(w: BooksWorld, amount = '1000.00') {
  await w.setStart(w.victoria.id)
  await w.addLines(w.victoria.id, [{ accountId: await w.wemaChild(), side: 'debit', amount }])
  await w.balance(w.victoria.id)
  const sent = await w.send(w.victoria.id)
  const requestId = sent.round.sent?.requestId ?? ''
  return { sent, requestId }
}

describe('who approves', T, () => {
  it('keeps an owner who sent the round out when another owner can approve, and lets that owner post it', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const second = await createMember(tx, w.org, { role: 'owner', name: 'Second Owner' })
      await w.setStart(w.victoria.id)
      await w.addLines(
        w.victoria.id,
        [{ accountId: await w.wemaChild(), side: 'debit', amount: '1000.00' }],
        w.owner,
      )
      await w.balance(w.victoria.id, w.owner)
      const sent = await w.send(w.victoria.id, w.owner)
      expect(sent.round.status).toBe('sent')
      const requestId = sent.round.sent?.requestId ?? ''
      await expect(w.decideAs(w.owner, requestId, 'approve')).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
      expect((await books(w))?.startedAt).toBeNull()
      const decided = await w.decideAs(
        await contextFor(tx, second.user, w.org),
        requestId,
        'approve',
      )
      expect(decided.ran).toBe(true)
      expect((await books(w))?.startedAt).not.toBeNull()
    }))

  it('lets nobody approve a second time, and posts one opening entry only', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const { requestId } = await sentRound(w)
      await w.decideAs(w.owner, requestId, 'approve')
      await expect(w.decideAs(w.owner, requestId, 'approve')).rejects.toMatchObject({
        code: expect.stringMatching(/^(BAD_REQUEST|FORBIDDEN|NOT_FOUND|CONFLICT)$/),
      })
      await expect(w.decideAs(w.owner, requestId, 'reject')).rejects.toMatchObject({
        code: expect.stringMatching(/^(BAD_REQUEST|FORBIDDEN|NOT_FOUND|CONFLICT)$/),
      })
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries.filter((e) => e.key === 'opening_balance:posted')).toHaveLength(1)
    }))

  it('turns an approver from another organization away without touching the round', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const { requestId } = await sentRound(w)
      const { createOrganization } = await import('@/test/factories')
      const other = await createOrganization(tx)
      await expect(
        w.decideAs(await contextFor(tx, other.owner, other), requestId, 'approve'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await requestStatus(w, requestId)).toBe('pending')
      expect((await roundsOf(w))[0]?.status).toBe('sent')
    }))
})

describe('how a request ends without posting', T, () => {
  it('hands the round back when its maker cancels, keeps the lines, and lets them send again', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const { requestId } = await sentRound(w)
      const sentVersion = (await roundsOf(w))[0]?.version ?? 0
      await cancelRequest(w.tunde.ctx, requestId)
      const [round] = await roundsOf(w)
      expect(round).toMatchObject({
        status: 'draft',
        sentAt: null,
        sentByUserId: null,
        approvalRequestId: null,
        startOn: null,
        fingerprint: null,
        totalDebits: null,
        countedGrnIds: [],
        lastApprovalRequestId: requestId,
      })
      expect(round?.version).toBeGreaterThan(sentVersion)
      expect((await books(w))?.openingSentAt).toBeNull()
      expect((await books(w))?.startedAt).toBeNull()
      const back = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(back.typed).toHaveLength(2)
      // Their own cancel, not a refusal: said plainly to them, by name to anyone else.
      expect(back.cameBack).toMatchObject({ note: 'You cancelled the request.', cancelled: true })
      expect((await getOpenings(w.owner, w.victoria.id)).cameBack?.note).toMatch(/^Cancelled by /)
      // The cancelled request can't be approved any more, and a fresh send works.
      await expect(w.decideAs(w.owner, requestId, 'approve')).rejects.toMatchObject({
        code: expect.stringMatching(/^(BAD_REQUEST|FORBIDDEN|NOT_FOUND|CONFLICT)$/),
      })
      const again = await w.send(w.victoria.id)
      expect(again.round.sent?.requestId).not.toBe(requestId)
      expect(await requestStatus(w, requestId)).toBe('cancelled')
    }))

  it('does not let anyone but the maker cancel it, and leaves it waiting', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const { requestId } = await sentRound(w)
      await expect(cancelRequest(w.owner, requestId)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await roundsOf(w))[0]?.status).toBe('sent')
    }))

  it('hands the round back when the request expires after its seven days, lifting the freeze', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const { requestId } = await sentRound(w)
      const later = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000)
      await expireDue(tx, later, w.org.id)
      expect(await requestStatus(w, requestId)).toBe('expired')
      expect((await roundsOf(w))[0]).toMatchObject({ status: 'draft', startOn: null })
      expect((await books(w))?.openingSentAt).toBeNull()
      await expect(w.decideAs(w.owner, requestId, 'approve')).rejects.toMatchObject({
        code: expect.stringMatching(/^(BAD_REQUEST|FORBIDDEN|NOT_FOUND|CONFLICT)$/),
      })
      // A receipt dated the start records again.
      const sub = await oldSale(w)
      await expect(
        w.record(w.tunde.user, sub, '1000000.00', { receivedOn: S }),
      ).resolves.toBeTruthy()
    }))

  it('does not hand a posted round back when a late release arrives for it', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const { requestId } = await sentRound(w)
      await w.decideAs(w.owner, requestId, 'approve')
      const { releaseOpenings } = await import('./start')
      await releaseOpenings(
        tx,
        w.org.id,
        { openingId: (await roundsOf(w))[0]?.id ?? '', version: 1 },
        { requestId },
      )
      expect((await roundsOf(w))[0]?.status).toBe('posted')
      expect((await books(w))?.startedAt).not.toBeNull()
    }))

  it('ignores a release for a request that is not the round’s current one', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const { requestId } = await sentRound(w)
      const { releaseOpenings } = await import('./start')
      const id = (await roundsOf(w))[0]?.id ?? ''
      await releaseOpenings(
        tx,
        w.org.id,
        { openingId: id, version: 1 },
        { requestId: '00000000-0000-7000-8000-000000000000' },
      )
      expect((await roundsOf(w))[0]).toMatchObject({ status: 'sent', approvalRequestId: requestId })
      expect((await books(w))?.openingSentAt).not.toBeNull()
    }))

  it('refuses a send at the version seen before the cancel, as stale', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const { requestId, sent } = await sentRound(w)
      await cancelRequest(w.tunde.ctx, requestId)
      const { sendOpenings } = await import('./send')
      await expect(
        sendOpenings(w.tunde.ctx, { entityId: w.victoria.id, version: sent.round.version }),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
    }))
})

describe('a request that ends when the maker leaves, or on an adjustment', T, () => {
  it('hands round 1 back with the leaver’s words and lifts the freeze', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const { requestId } = await sentRound(w)
      await cancelForLeaver(tx, {
        organizationId: w.org.id,
        memberId: w.tunde.ctx.member.id,
        makerName: 'Tunde Ola',
        actor: { userId: w.org.owner.id, name: 'Olumide Bankole' },
      })
      expect(await requestStatus(w, requestId)).toBe('cancelled')
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(round).toMatchObject({ status: 'draft', sent: null })
      expect(round.cameBack?.note).toContain('Tunde Ola')
      expect((await books(w))?.openingSentAt).toBeNull()
    }))

  it('hands an adjustment back as a draft when cancelled, leaving the started books alone', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.startVictoria()
      const before = await books(w)
      await adjustOpenings(w.tunde.ctx, w.victoria.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.code('1240'), side: 'debit', amount: '5.00' },
        { accountId: await w.code('3200'), side: 'credit', amount: '5.00' },
      ])
      const sent = await w.send(w.victoria.id)
      await cancelRequest(w.tunde.ctx, sent.round.sent?.requestId ?? '')
      const after = await books(w)
      expect(after?.startedAt).toEqual(before?.startedAt)
      expect(after?.openingSentAt).toEqual(before?.openingSentAt)
      const two = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(two).toMatchObject({ round: 2, status: 'draft' })
      expect(two.typed).toHaveLength(2)
      expect((await w.send(w.victoria.id)).round.status).toBe('sent')
    }))

  it('hands an expired adjustment back too, and a late approval of it finds nothing to post', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.startVictoria()
      await adjustOpenings(w.tunde.ctx, w.victoria.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.code('1240'), side: 'debit', amount: '5.00' },
        { accountId: await w.code('3200'), side: 'credit', amount: '5.00' },
      ])
      const sent = await w.send(w.victoria.id)
      const requestId = sent.round.sent?.requestId ?? ''
      await expireDue(tx, new Date(Date.now() + 8 * 24 * 60 * 60 * 1000), w.org.id)
      expect((await getOpenings(w.tunde.ctx, w.victoria.id)).status).toBe('draft')
      await expect(w.decideAs(w.owner, requestId, 'approve')).rejects.toMatchObject({
        code: expect.stringMatching(/^(CONFLICT|NOT_FOUND|BAD_REQUEST|FORBIDDEN)$/),
      })
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries.filter((e) => e.key === 'opening_balance:posted')).toHaveLength(1)
    }))
})

describe('approval while the figures or the people move', T, () => {
  it('expires with the words when the sender has since been limited to another company', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const { requestId } = await sentRound(w)
      await tx.insert(memberEntityLimits).values({
        organizationId: w.org.id,
        memberId: w.tunde.ctx.member.id,
        entityId: w.parkview.id,
      })
      await expect(w.decideAs(w.owner, requestId, 'approve')).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      expect((await books(w))?.startedAt).toBeNull()
      expect((await roundsOf(w))[0]?.status).toBe('draft')
    }))

  it('expires when a month was locked over the start after the adjustment was sent', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.startVictoria()
      await adjustOpenings(w.tunde.ctx, w.victoria.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.code('1240'), side: 'debit', amount: '2000000.00' },
        { accountId: await w.code('3200'), side: 'credit', amount: '2000000.00' },
      ])
      const sent = await w.send(w.victoria.id)
      await w.lockThrough(w.victoria.id, AFTER_S)
      await expect(
        w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve'),
      ).rejects.toMatchObject({ data: { reason: 'approval_stale' } })
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(round).toMatchObject({ round: 2, status: 'draft' })
      expect(round.cameBack?.note).toBe(OPENINGS_LOCKED_MESSAGE)
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries.filter((e) => e.key === 'opening_balance:posted')).toHaveLength(1)
    }))

  it('expires when a typed line was changed behind the sent round’s back', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const { requestId } = await sentRound(w)
      // Past the lines guard, as a forgotten path would.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update opening_balance_lines set debit = debit + 0.01,
        currency_amount = currency_amount + 0.01 where organization_id = ${w.org.id}
        and debit > 0`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(w.decideAs(w.owner, requestId, 'approve')).rejects.toMatchObject({
        data: { reason: 'approval_stale' },
      })
      expect((await books(w))?.startedAt).toBeNull()
      expect(OPENINGS_CHANGED_MESSAGE.length).toBeGreaterThan(0)
    }))

  it('stays valid and covers the sale when a receipt dated after the start arrives in between', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.paidOn('A-02', '10000000.00', BEFORE)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.wemaChild(), side: 'debit', amount: '10000000.00' },
      ])
      const sent = await w.send(w.victoria.id)
      const late = await w.paidOn('A-03', '3000000.00', TODAY)
      const decided = await w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve')
      expect(decided.ran).toBe(true)
      const caught = await runCatchUp(tx, w.org.id, w.victoria.id)
      expect(caught).toMatchObject({ outcome: 'finished', posted: 1 })
      expect(await saleBalance(tx, w.org.id, late.sub, '2200')).toMatchObject({
        ngn: '-3000000.00',
      })
    }))

  it('still posts when a pre-start receipt is reversed between the send and the approval, and nets the sale to nothing', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.reverseRule()
      const early = await w.paidOn('A-02', '10000000.00', BEFORE)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.wemaChild(), side: 'debit', amount: '10000000.00' },
      ])
      const sent = await w.send(w.victoria.id)
      const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: early.receiptId,
        reason: 'wrong_subscription',
        note: 'Wrong buyer',
      })
      if (out.status !== 'pending') throw new Error('expected pending')
      await w.client(w.aisha.user).client.approvals.decide({
        requestId: out.requestId,
        decision: 'approve',
      })
      const decided = await w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve')
      expect(decided.ran).toBe(true)
      await runCatchUp(tx, w.org.id, w.victoria.id)
      expect(await saleBalance(tx, w.org.id, early.sub, '2200')).toMatchObject({ ngn: '0.00' })
    }))
})

describe('adjusting after the books start', T, () => {
  const pair = async (w: BooksWorld, amount: string) => [
    { accountId: await w.code('1240'), side: 'debit' as const, amount },
    { accountId: await w.code('3200'), side: 'credit' as const, amount },
  ]

  it('refuses a one-sided adjustment, and a worked-out control account on it', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.startVictoria()
      await adjustOpenings(w.tunde.ctx, w.victoria.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.code('1240'), side: 'debit', amount: '2000000.00' },
      ])
      await expect(w.send(w.victoria.id)).rejects.toMatchObject({
        data: { reason: 'not_balanced' },
        message: 'Debits and credits differ by ₦2,000,000.00.',
      })
      await expect(
        w.addLines(w.victoria.id, [
          { accountId: await w.code('2200'), side: 'credit', amount: '2000000.00' },
        ]),
      ).rejects.toMatchObject({ data: { reason: 'control_account' } })
    }))

  it('opens round 3 after round 2 posts, and one adjustment at a time', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.startVictoria()
      const two = await adjustOpenings(w.tunde.ctx, w.victoria.id)
      await w.addLines(w.victoria.id, await pair(w, '2000000.00'))
      const sent = await w.send(w.victoria.id)
      // While round 2 waits, opening another returns it.
      expect((await adjustOpenings(w.tunde.ctx, w.victoria.id)).id).toBe(two.id)
      await w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve')
      const three = await adjustOpenings(w.tunde.ctx, w.victoria.id)
      expect(three).toMatchObject({ round: 3, status: 'draft', typed: [] })
      expect((await roundsOf(w)).map((r) => [r.round, r.status])).toEqual([
        [1, 'posted'],
        [2, 'posted'],
        [3, 'draft'],
      ])
    }))

  it('posts each adjustment on the start, numbered in order, and does not restart the catch-up', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.paidOn('A-03', '5000000.00', TODAY)
      await w.startVictoria()
      const before = await books(w)
      await adjustOpenings(w.tunde.ctx, w.victoria.id)
      await w.addLines(w.victoria.id, await pair(w, '0.10'))
      const sent = await w.send(w.victoria.id)
      await w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve')
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      const opening = entries.filter((e) => e.key === 'opening_balance:posted')
      expect(opening.map((e) => e.entryDate)).toEqual([S, S])
      expect(opening[1]?.lines).toEqual(['Dr 1240 0.10', 'Cr 3200 0.10'])
      const after = await books(w)
      expect(after?.catchUpTotal).toBe(before?.catchUpTotal)
      expect(after?.catchUpStartedAt).toEqual(before?.catchUpStartedAt)
    }))

  it('refuses to send an adjustment once a month is locked, in the books’ words', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.startVictoria()
      await adjustOpenings(w.tunde.ctx, w.victoria.id)
      await w.addLines(w.victoria.id, await pair(w, '1000.00'))
      await w.lockThrough(w.victoria.id, AFTER_S)
      await expect(w.send(w.victoria.id)).rejects.toMatchObject({
        data: { reason: 'books_locked' },
        message: OPENINGS_LOCKED_MESSAGE,
      })
      expect((await roundsOf(w)).at(-1)?.status).toBe('draft')
    }))

  it('refuses a draft round to take a line on a wrong version, and the stale words say so', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.startVictoria()
      const two = await adjustOpenings(w.tunde.ctx, w.victoria.id)
      const { sendOpenings } = await import('./send')
      await expect(
        sendOpenings(w.tunde.ctx, { entityId: w.victoria.id, version: two.version + 5 }),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
    }))
})

describe('the start freeze and a late sale', T, () => {
  it('refuses a receipt dated the start while waiting, and takes one dated the day after', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await sentRound(w)
      const sub = await oldSale(w)
      await expect(
        w.record(w.tunde.user, sub, '1000.00', { receivedOn: BEFORE }),
      ).rejects.toMatchObject({ data: { reason: 'books_before_start' } })
      await expect(
        w.record(w.tunde.user, sub, '1000.00', { receivedOn: TODAY }),
      ).resolves.toBeTruthy()
    }))
})

describe('the start date and the company around a sent round', T, () => {
  it('refuses to move the start date while the round waits, and the sent start stays', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await sentRound(w)
      const b = await getBooks(w.owner, w.victoria.id)
      await expect(
        updateBooks(w.owner, {
          entityId: w.victoria.id,
          version: b.version,
          ledgerStartOn: monthEndBefore(S),
        }),
      ).rejects.toMatchObject({
        code: expect.stringMatching(/^(BAD_REQUEST|FORBIDDEN|NOT_FOUND|CONFLICT)$/),
      })
      expect((await books(w))?.ledgerStartOn).toBe(S)
      expect((await roundsOf(w))[0]?.startOn).toBe(S)
    }))

  it('refuses to move the start date once the books have started, and still takes VAT on costs', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.startVictoria()
      const b = await getBooks(w.owner, w.victoria.id)
      await expect(
        updateBooks(w.owner, {
          entityId: w.victoria.id,
          version: b.version,
          ledgerStartOn: monthEndBefore(S),
        }),
      ).rejects.toMatchObject({
        code: expect.stringMatching(/^(BAD_REQUEST|FORBIDDEN|NOT_FOUND|CONFLICT)$/),
      })
      await expect(
        updateBooks(w.owner, {
          entityId: w.victoria.id,
          version: b.version,
          vatOnCosts: 'claim_back',
        }),
      ).resolves.toBeTruthy()
      expect((await books(w))?.ledgerStartOn).toBe(S)
    }))

  it('answers not found for an archived company on every opening balances call', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setStart(w.parkview.id)
      await getOpenings(w.tunde.ctx, w.parkview.id)
      await tx.execute(sql`update entities set archived_at = now(), status = 'archived'
        where organization_id = ${w.org.id} and id = ${w.parkview.id}`)
      await expect(getOpenings(w.tunde.ctx, w.parkview.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(adjustOpenings(w.tunde.ctx, w.parkview.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        sendOpenings(w.tunde.ctx, { entityId: w.parkview.id, version: 1 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})
