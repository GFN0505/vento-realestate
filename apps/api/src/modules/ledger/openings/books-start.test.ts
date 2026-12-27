import { addDays, dueDateText, pickDimensionThenSendMessage } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { eligibleForRequest } from '@/approvals/eligibility'
import {
  auditEvents,
  booksSettings,
  memberProjectLimits,
  openingBalances,
  postingLinks,
} from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { runCatchUp } from '../catch-up/run'
import { ledgerOf } from '../posting.test-world'
import { AFTER_S, BEFORE, type BooksWorld, booksWorld, S } from './books-start.test-world'
import { adjustOpenings, getOpenings } from './draft'
import { backdate } from './openings.test-world'

// Sending and approving (Finance slice 3 plan §5, §9 "Openings and approval", decisions 0057 and
// 0068), through the real services and the approvals engine: send refuses what can't post and
// freezes the books before the start; the sender can't approve; the owner's approval posts one
// entry dated the start, starts the books, covers what the opening balances counted and leaves
// the rest to the catch-up; a request that ends without posting hands the round back; a round
// whose figures moved expires with the words; adjustments are typed lines only.

const T = { timeout: 90_000 }

const books = async (w: BooksWorld, entityId = w.victoria.id) =>
  (
    await w.tx
      .select()
      .from(booksSettings)
      .where(and(eq(booksSettings.organizationId, w.org.id), eq(booksSettings.entityId, entityId)))
  )[0]

/** A sale subscribed before the start, as an import or an older record would leave it. */
async function oldSale(w: BooksWorld) {
  const sub = await w.offer('C-01', w.adaeze.id, { listPrice: '98000000.00' })
  await w.tx.execute(sql`set local session_replication_role = replica`)
  await w.tx.execute(sql`update subscriptions set subscribed_on = ${BEFORE} where id = ${sub}`)
  await w.tx.execute(sql`set local session_replication_role = origin`)
  return sub
}

const wema = (w: BooksWorld, amount: string) => async () => [
  { accountId: await w.wemaChild(), side: 'debit' as const, amount },
]

describe('send for approval', T, () => {
  it('refuses an unbalanced round, no start, a start that isn’t a past month-end, and nothing', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await expect(w.send(w.victoria.id)).rejects.toMatchObject({
        data: { reason: 'start_not_set' },
      })
      await w.setStart(w.victoria.id)
      await expect(w.send(w.victoria.id)).rejects.toMatchObject({
        data: { reason: 'nothing_to_send' },
      })
      await w.addLines(w.victoria.id, await wema(w, '50000')())
      await expect(w.send(w.victoria.id)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'not_balanced' },
        message: 'Debits and credits differ by ₦50,000.00.',
      })
      await w.balance(w.victoria.id)
      // A start written past the service (slice 2's factory starts on any day).
      await tx.execute(sql`update books_settings set ledger_start_on = ${addDays(S, -1)}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await expect(w.send(w.victoria.id)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'start_not_past' },
      })
      expect((await books(w))?.openingSentAt).toBeNull()
    }))

  it('refuses with no rule for the company: opening balances never post on one word', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await tx.execute(sql`delete from approval_rules where organization_id = ${w.org.id}
        and action_key = 'finance.opening_balances.post'`)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, await wema(w, '1000')())
      await w.balance(w.victoria.id)
      await expect(w.send(w.victoria.id)).rejects.toMatchObject({ data: { reason: 'no_rule' } })
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(round.status).toBe('draft')
    }))

  it('waits for the owner, freezes the books before the start, and keeps the sender out', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, await wema(w, '1000')())
      await w.balance(w.victoria.id)
      const sent = await w.send(w.victoria.id)
      expect(sent.notice).toMatch(/^Sent to .+ for approval$/)
      expect(sent.round).toMatchObject({ status: 'sent', startOn: S, sent: { by: 'Tunde Ola' } })
      const requestId = sent.round.sent?.requestId ?? ''
      expect((await books(w))?.openingSentAt).not.toBeNull()
      // Lines can't change while it waits.
      await expect(w.balance(w.victoria.id)).rejects.toMatchObject({
        data: { reason: 'opening_sent' },
        message:
          'These opening balances are waiting for approval. Cancel the request to change them.',
      })
      // A receipt dated on or before the start is refused, naming the company and first day.
      const sub = await oldSale(w)
      await expect(
        w.record(w.tunde.user, sub, '1000000.00', { receivedOn: S }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_before_start' },
        message: `Books for ${w.victoria.name} in Vento Real Estate start on ${dueDateText(addDays(S, 1))}. Date it later, or ask your accountant to adjust the opening balances.`,
      })
      await expect(w.decideAs(w.tunde.ctx, requestId, 'approve')).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }))
})

describe('approval', T, () => {
  it('posts one entry dated the start, starts the books, covers, and the catch-up posts the rest', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const before = await w.paidOn('A-02', '10000000.00', BEFORE)
      const after = await w.paidOn('A-03', '5000000.00', TODAY)
      const { decided, caught } = await w.startVictoria()
      expect(decided).toMatchObject({ ran: true })
      expect(caught).toMatchObject({ outcome: 'finished', posted: 1 })
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries.map((e) => [e.number, e.key, e.entryDate])).toEqual([
        [1, 'opening_balance:posted', S],
        [2, 'receipt:recorded', TODAY],
      ])
      expect(entries[0]?.lines).toEqual([
        expect.stringMatching(/^Dr 1100-\d\d 150000000\.00$/),
        'Cr 3200 140000000.00',
        'Cr 2200 10000000.00',
      ])
      const b = await books(w)
      expect(b).toMatchObject({ catchUpTotal: 1, catchUpDone: 1 })
      expect(b?.startedAt).not.toBeNull()
      expect(b?.catchUpFinishedAt).not.toBeNull()
      const links = await tx
        .select({ id: postingLinks.sourceId, outcome: postingLinks.outcome })
        .from(postingLinks)
        .where(
          and(eq(postingLinks.organizationId, w.org.id), eq(postingLinks.sourceType, 'receipt')),
        )
      expect(links).toEqual(
        expect.arrayContaining([
          { id: before.receiptId, outcome: 'covered' },
          { id: after.receiptId, outcome: 'posted' },
        ]),
      )
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(round).toMatchObject({
        status: 'posted',
        posted: { number: 'JE-0001', approvedBy: expect.any(String) },
        canAdjust: true,
        workedOut: [{ kind: 'buyer_money_held', count: 1, ngn: '10000000.00' }],
        balanced: true,
      })
      const events = await tx
        .select({ action: auditEvents.action, metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            sql`${auditEvents.action} in ('finance.opening_balances.posted', 'finance.books.started')`,
          ),
        )
      expect(events.map((e) => e.action).sort()).toEqual([
        'finance.books.started',
        'finance.opening_balances.posted',
      ])
      expect(events[0]?.metadata).toMatchObject({ approvalRequestId: expect.any(String) })
    }))

  it('names the company and the records to post in its notice', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.paidOn('A-03', '5000000.00', TODAY)
      const { decided } = await w.startVictoria()
      expect(decided.notice).toBe(`Post opening balances for ${w.victoria.name} approved`)
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.books.started'),
          ),
        )
      expect(event?.metadata).toMatchObject({ toPost: 1, startOn: S })
    }))

  it('a rejection hands the round back as a draft with its lines and the note, and lifts the freeze', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, await wema(w, '1000')())
      await w.balance(w.victoria.id)
      const sent = await w.send(w.victoria.id)
      await w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'reject')
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(round).toMatchObject({
        status: 'draft',
        sent: null,
        cameBack: { note: 'Rejected by Olumide Bankole: Check the land figure' },
      })
      expect(round.typed).toHaveLength(2)
      expect((await books(w))?.openingSentAt).toBeNull()
      // The freeze is gone: a receipt dated the start records again.
      const sub = await oldSale(w)
      await expect(
        w.record(w.tunde.user, sub, '1000000.00', { receivedOn: S }),
      ).resolves.toBeTruthy()
    }))

  it('expires with the words when a worked-out figure moved after the send', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.paidOn('A-02', '10000000.00', BEFORE)
      const late = await w.paidOn('A-03', '2000000.00', TODAY)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, await wema(w, '10000000.00')())
      const sent = await w.send(w.victoria.id)
      // Forced in past the freeze, as a forgotten path might: a receipt now dated before the start.
      await backdate(tx, 'receipts', { column: 'id', id: late.receiptId }, BEFORE)
      await expect(
        w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve'),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'approval_stale' } })
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(round).toMatchObject({
        status: 'draft',
        cameBack: {
          note: 'The opening balances changed since they were sent. Check them and send again.',
        },
      })
      expect((await books(w))?.startedAt).toBeNull()
    }))

  it('expires when an account it posts to was switched off after the send', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const prepaid = await w.code('1240')
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, [{ accountId: prepaid, side: 'debit', amount: '1000' }])
      await w.balance(w.victoria.id)
      const sent = await w.send(w.victoria.id)
      await tx.execute(sql`update ledger_account_companies set switched_off_at = now(),
          switched_off_by_user_id = ${w.org.owner.id}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
          and account_id = ${prepaid}`)
      await expect(
        w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve'),
      ).rejects.toMatchObject({ data: { reason: 'approval_stale' } })
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(round.cameBack?.note).toBe(
        `1240 Prepayments was archived or switched off for ${w.victoria.name} after these were sent. Check them and send again.`,
      )
    }))

  it('expires when an account it posts to needs a detail the line lacks, added after the send', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const prepaid = await w.code('1240')
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, [{ accountId: prepaid, side: 'debit', amount: '1000' }])
      await w.balance(w.victoria.id)
      const sent = await w.send(w.victoria.id)
      // Slice 5's re-check at execute: a requirement added since (as 0100 adds the other company).
      await tx.execute(sql`update ledger_accounts
        set required_dimensions = array['project']::ledger_dimension[], version = version + 1
        where organization_id = ${w.org.id} and id = ${prepaid}`)
      await expect(
        w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve'),
      ).rejects.toMatchObject({ data: { reason: 'approval_stale' } })
      const round = await getOpenings(w.tunde.ctx, w.victoria.id)
      expect(round.cameBack?.note).toBe(pickDimensionThenSendMessage('1240 Prepayments', 'project'))
      expect((await books(w))?.startedAt).toBeNull()
    }))

  it('keeps an owner limited to projects from approving, seeing or being emailed (0060)', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      const limited = await createMember(tx, w.org, { role: 'owner', projectIds: [w.pv.id] })
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, await wema(w, '1000')())
      await w.balance(w.victoria.id)
      const sent = await w.send(w.victoria.id)
      const requestId = sent.round.sent?.requestId ?? ''
      const emailed = await eligibleForRequest(tx, w.org.id, requestId)
      expect(emailed.map((p) => p.userId)).not.toContain(limited.user.id)
      const ctx = await contextFor(tx, limited.user, w.org)
      await expect(w.decideAs(ctx, requestId, 'approve')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        clientAs(tx, limited.user).client.approvals.get({ id: requestId }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await books(w))?.startedAt).toBeNull()
    }))

  it('a sole owner’s send posts at once, marked as nobody else could approve', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, await wema(w, '1000')(), w.owner)
      await w.balance(w.victoria.id, w.owner)
      const sent = await w.send(w.victoria.id, w.owner)
      expect(sent.notice).toBe(`Books started for ${w.victoria.name}`)
      expect(sent.round.status).toBe('posted')
      expect(sent.afterCommit).not.toBeNull()
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.opening_balances.posted'),
          ),
        )
      expect(event?.metadata).toMatchObject({ noApprover: true })
      expect(await runCatchUp(tx, w.org.id, w.victoria.id)).toMatchObject({ outcome: 'finished' })
    }))
})

describe('adjusting opening balances', T, () => {
  it('posts typed lines only, dated the start, as another approved round', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.paidOn('A-02', '10000000.00', BEFORE)
      await w.startVictoria()
      const round2 = await adjustOpenings(w.tunde.ctx, w.victoria.id)
      expect(round2).toMatchObject({ round: 2, status: 'draft', workedOut: [], startOn: S })
      expect((await adjustOpenings(w.tunde.ctx, w.victoria.id)).id).toBe(round2.id)
      await w.addLines(w.victoria.id, [
        { accountId: await w.code('1240'), side: 'debit', amount: '2000000.00' },
        { accountId: await w.code('3200'), side: 'credit', amount: '2000000.00' },
      ])
      const sent = await w.send(w.victoria.id)
      const decided = await w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve')
      expect(decided.ran).toBe(true)
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries.at(-1)).toMatchObject({
        key: 'opening_balance:posted',
        entryDate: S,
        lines: ['Dr 1240 2000000.00', 'Cr 3200 2000000.00'],
      })
    }))

  it('is refused before the books start and once a month is locked', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await getOpenings(w.tunde.ctx, w.victoria.id)
      await expect(adjustOpenings(w.tunde.ctx, w.victoria.id)).resolves.toMatchObject({ round: 1 })
      await w.startVictoria()
      await w.lockThrough(w.victoria.id, AFTER_S)
      await expect(adjustOpenings(w.tunde.ctx, w.victoria.id)).rejects.toMatchObject({
        data: { reason: 'books_locked' },
        message: "Opening balances can't change once a month is locked.",
      })
    }))
})

describe('opening balances outside the viewer’s companies', T, () => {
  it('are not found in another organization or outside a member’s companies', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await getOpenings(w.tunde.ctx, w.victoria.id)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      await expect(
        getOpenings(await contextFor(tx, kemi.user, w.org), w.victoria.id),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const other = await createOrganization(tx)
      await expect(
        getOpenings(await contextFor(tx, other.owner, other), w.victoria.id),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const rounds = await tx
        .select({ id: openingBalances.id })
        .from(openingBalances)
        .where(eq(openingBalances.entityId, w.victoria.id))
      expect(rounds).toHaveLength(1)
    }))
})

describe('foreign bank lines and rates', T, () => {
  it('posts a GBP bank line at its rate, keeping currency, amount, rate, source and date', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, [
        {
          accountId: await w.gbpAccount(),
          side: 'debit',
          amount: '12600.00',
          fx: { rate: '1960.5', source: 'cbn_official', date: S },
        },
      ])
      await w.balance(w.victoria.id)
      const sent = await w.send(w.victoria.id)
      await w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve')
      const [opening] = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(opening?.lines).toEqual([
        expect.stringMatching(/^Dr 1150-\d\d 24702300\.00 GBP 12600\.00 @1960\.500000$/),
        'Cr 3200 24702300.00',
      ])
      const [line] = (
        await tx.execute<{
          currency: string
          currency_amount: string
          fx_rate: string
          fx_rate_source: string
          fx_rate_date: string
        }>(sql`select l.currency, l.currency_amount::text, l.fx_rate::text, l.fx_rate_source::text,
            l.fx_rate_date::text from journal_lines l
          where l.organization_id = ${w.org.id} and l.entry_id = ${opening?.id}
            and l.currency = 'GBP'`)
      ).rows
      expect(line).toEqual({
        currency: 'GBP',
        currency_amount: '12600.00',
        fx_rate: '1960.500000',
        fx_rate_source: 'cbn_official',
        fx_rate_date: S,
      })
      const [sums] = (
        await tx.execute<{ net: string }>(sql`select sum(debit - credit)::text as net
          from journal_lines where organization_id = ${w.org.id} and entry_id = ${opening?.id}`)
      ).rows
      expect(sums?.net).toBe('0.00')
    }))

  it('refuses a rate dated after the start when typed, and again at send if the start moved', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setStart(w.victoria.id)
      const gbp = await w.gbpAccount()
      const late = { rate: '1960', source: 'cbn_official' as const, date: addDays(S, 1) }
      await expect(
        w.addLines(w.victoria.id, [{ accountId: gbp, side: 'debit', amount: '100.00', fx: late }]),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'fx_after_start' },
        message: `A rate dated after ${dueDateText(S)} can't value a balance at the start. Use the rate on ${dueDateText(S)}.`,
      })
      // Dated the day before the start: taken, with the warning on the round.
      const early = { ...late, date: addDays(S, -1) }
      const round = await w.addLines(w.victoria.id, [
        { accountId: gbp, side: 'debit', amount: '100.00', fx: early },
      ])
      expect(round.ratesNotAtStart).toEqual([
        { lineId: round.typed[0]?.id, code: round.typed[0]?.code, rateDate: addDays(S, -1) },
      ])
      await w.balance(w.victoria.id)
      // The start moved a month earlier behind the line's back: send refuses it.
      const earlier = addDays(`${S.slice(0, 8)}01`, -1)
      await tx.execute(sql`update books_settings set ledger_start_on = ${earlier}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await expect(w.send(w.victoria.id)).rejects.toMatchObject({
        data: { reason: 'fx_after_start' },
      })
    }))
})

describe('the maker and the records between send and approval', T, () => {
  it('expires when the sender has since been limited to projects', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, await wema(w, '1000')())
      await w.balance(w.victoria.id)
      const sent = await w.send(w.victoria.id)
      await tx.insert(memberProjectLimits).values({
        organizationId: w.org.id,
        memberId: w.tunde.member.id,
        projectId: w.vg.id,
      })
      await expect(
        w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve'),
      ).rejects.toMatchObject({ data: { reason: 'approval_stale' } })
      expect((await books(w))?.startedAt).toBeNull()
    }))

  it('a sale ended after the send leaves the approval valid, and the catch-up posts its refund', () =>
    withRollback(async (tx) => {
      const w = await booksWorld(tx)
      await w.setTerms({ percent: '10.00', clause: null }, { percent: '10.00', clause: null })
      const paid = await w.paidOn('A-02', '10000000.00', BEFORE)
      await w.setStart(w.victoria.id)
      await w.addLines(w.victoria.id, await wema(w, '10000000.00')())
      const sent = await w.send(w.victoria.id)
      const { refundId } = await w.endWithRefund(paid.sub, 'cancelled')
      const decided = await w.decideAs(w.owner, sent.round.sent?.requestId ?? '', 'approve')
      expect(decided.ran).toBe(true)
      await runCatchUp(tx, w.org.id, w.victoria.id)
      const links = await tx
        .select({ outcome: postingLinks.outcome, event: postingLinks.event })
        .from(postingLinks)
        .where(and(eq(postingLinks.organizationId, w.org.id), eq(postingLinks.sourceId, refundId)))
      expect(links).toEqual([{ outcome: 'posted', event: 'due' }])
    }))
})

describe('a delivery between send and approval', T, () => {
  it('leaves the approval valid, is not covered, and the catch-up posts it once', () =>
    withRollback(async (tx) => {
      const { procurementWorld, receive } = await import(
        '@/modules/projects/procurement.test-world'
      )
      const { createApprovalRule, createPurchaseOrder, ledgerReady } = await import(
        '@/test/factories'
      )
      const { getBooks, updateBooks } = await import('../books-settings')
      const { balanceWithEquity, setOpeningLine } = await import('./draft')
      const { sendOpenings } = await import('./send')
      const { decide } = await import('@/approvals/engine')
      const { approvalPlugins } = await import('@/approvals/registry')
      const w = await procurementWorld(tx)
      await ledgerReady(tx, w.org)
      await createApprovalRule(tx, w.org, {
        actionKey: 'finance.opening_balances.post',
        steps: [['owner']],
      })
      const owner = await w.ctxOf(w.org.owner)
      const aisha = await w.ctxOf(w.aisha.user)
      const books = await getBooks(owner, w.victoria.id)
      await updateBooks(owner, {
        entityId: w.victoria.id,
        version: books.version,
        ledgerStartOn: S,
      })
      const prepaid = (
        await tx.execute<{ id: string }>(sql`select id from ledger_accounts
          where organization_id = ${w.org.id} and code = '1240'`)
      ).rows[0]?.id
      let round = await getOpenings(aisha, w.victoria.id)
      round = await setOpeningLine(aisha, {
        entityId: w.victoria.id,
        version: round.version,
        line: { accountId: prepaid ?? '', side: 'debit', amount: '1000.00' },
      })
      round = await balanceWithEquity(aisha, { entityId: w.victoria.id, version: round.version })
      const sent = await sendOpenings(aisha, {
        entityId: w.victoria.id,
        version: round.version,
        note: 'Old books',
      })
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [{ phase: 'substructure', quantity: '100', rate: '9800' }],
      })
      const grn = await receive(w, po, {
        lines: [{ poLineId: po.lines[0]?.id ?? '', accepted: '100' }],
      })
      expect(grn.receipt.receivedOn > S).toBe(true)
      const decided = await decide(
        owner,
        { requestId: sent.round.sent?.requestId ?? '', decision: 'approve' },
        approvalPlugins(),
      )
      expect(decided.ran).toBe(true)
      const linkOf = async () =>
        tx
          .select({ outcome: postingLinks.outcome })
          .from(postingLinks)
          .where(
            and(
              eq(postingLinks.organizationId, w.org.id),
              eq(postingLinks.sourceType, 'grn'),
              eq(postingLinks.sourceId, grn.receipt.id),
            ),
          )
      expect(await linkOf()).toEqual([])
      await runCatchUp(tx, w.org.id, w.victoria.id)
      expect(await linkOf()).toEqual([{ outcome: 'posted' }])
    }))
})
