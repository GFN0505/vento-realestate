import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { approvalRequests, booksSettings, journalEntries, openingBalances } from '@/db/schema'
import { expectedAllocation } from '@/modules/payments/receipts-read'
import { TODAY } from '@/modules/sales/sales.test-world'
import { contextFor, createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { getBooks, updateBooks } from '../books-settings'
import { runCatchUp } from '../catch-up/run'
import { BEFORE, booksWorld, S } from './books-start.test-world'
import { adjustOpenings, getOpenings } from './draft'
import { sendOpenings } from './send'

// The books start on real connections (Finance slice 3 plan §6, §9 "Races"): sends, approvals and
// live receipts racing for one company. Each test commits its own organization. Whatever order
// the database picks, one request, one opening entry, no deadlock, and a receipt is never both
// recorded and missing from what was counted.

const T = { timeout: 120_000 }
const deadlock = (e: unknown) => /deadlock|40P01/i.test(e instanceof Error ? e.message : String(e))

const settle = <R>(p: Promise<R>) =>
  p.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  )

/**
 * A committed organization (the factories need a transaction to build it), with its people's
 * contexts rebuilt on the pool so each call below is its own connection.
 */
async function committed(units: string[] = [], o: { oldSales?: boolean } = {}) {
  const made = await db.transaction(async (tx) => {
    const w = await booksWorld(tx)
    const subs: string[] = []
    for (const unit of units) {
      const sub = await w.offer(unit, w.adaeze.id)
      if (o.oldSales) {
        await tx.execute(sql`set local session_replication_role = replica`)
        await tx.execute(sql`update subscriptions set subscribed_on = ${BEFORE} where id = ${sub}`)
        await tx.execute(sql`set local session_replication_role = origin`)
      }
      subs.push(sub)
    }
    return { w, subs, wemaChild: await w.wemaChild(), wema: w.wema }
  })
  const { w } = made
  const owner = await contextFor(db, w.org.owner, w.org)
  const tunde = await contextFor(db, w.tunde.user, w.org)
  const start = async () => {
    const b = await getBooks(owner, w.victoria.id)
    await updateBooks(owner, { entityId: w.victoria.id, version: b.version, ledgerStartOn: S })
  }
  const receive = async (sub: string, amount: string, receivedOn: string) =>
    clientAs(db, w.tunde.user).client.finance.receipts.record({
      subscriptionId: sub,
      amount,
      currency: 'NGN',
      receivedOn,
      method: 'bank_transfer',
      collectionAccountId: made.wema,
      bankReference: `RACE-${receivedOn}-${amount}`,
      note: null,
      fx: null,
      expectedAllocation: await expectedAllocation(db, w.org.id, sub, amount, receivedOn),
      duplicateOf: null,
      emailReceipt: false,
      requestKey: null,
    })
  return { ...made, owner, tunde, start, receive }
}
type Committed = Awaited<ReturnType<typeof committed>>

/** The start set, Wema's balance typed and equity put on: ready to send. */
async function ready(c: Committed, amount = '1000.00') {
  await c.start()
  await c.w.addLines(c.w.victoria.id, [{ accountId: c.wemaChild, side: 'debit', amount }], c.tunde)
  await c.w.balance(c.w.victoria.id, c.tunde)
}

const reasonOf = (e: unknown) => (e as { data?: { reason?: string } }).data?.reason

const requestsOf = (c: Committed) =>
  db
    .select({ id: approvalRequests.id, status: approvalRequests.status })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.organizationId, c.w.org.id),
        eq(approvalRequests.actionKey, 'finance.opening_balances.post'),
      ),
    )

const entriesOf = (c: Committed) =>
  db
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.organizationId, c.w.org.id),
        eq(journalEntries.entityId, c.w.victoria.id),
      ),
    )

describe('two sends for one draft', () => {
  it('lets one through and refuses the other, leaving one request', T, async () => {
    const c = await committed()
    await ready(c)
    const version = (await getOpenings(c.tunde, c.w.victoria.id)).version
    const send = () =>
      settle(sendOpenings(c.tunde, { entityId: c.w.victoria.id, version, note: 'Old books' }))
    const results = await Promise.all([send(), send()])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    const refused = results.find((r) => !r.ok)
    if (!refused || refused.ok) throw new Error('expected one refusal')
    expect(deadlock(refused.error)).toBe(false)
    expect(['opening_sent', 'stale']).toContain(reasonOf(refused.error))
    expect(await requestsOf(c)).toHaveLength(1)
  })
})

describe('two approvals of one request', () => {
  it('post one opening entry, and the second approver is told it already ended', T, async () => {
    const c = await committed()
    await ready(c)
    const second = await createMember(db, c.w.org, { role: 'owner', name: 'Second Owner' })
    const sent = await c.w.send(c.w.victoria.id, c.tunde)
    const requestId = sent.round.sent?.requestId ?? ''
    const other = await contextFor(db, second.user, c.w.org)
    const results = await Promise.all([
      settle(c.w.decideAs(c.owner, requestId, 'approve')),
      settle(c.w.decideAs(other, requestId, 'approve')),
    ])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    for (const r of results) if (!r.ok) expect(deadlock(r.error)).toBe(false)
    expect(await entriesOf(c)).toHaveLength(1)
    const [round] = await db
      .select({ status: openingBalances.status })
      .from(openingBalances)
      .where(eq(openingBalances.organizationId, c.w.org.id))
    expect(round?.status).toBe('posted')
  })

  it(
    'an approval and a rejection together end one way, never posting after a rejection',
    T,
    async () => {
      const c = await committed()
      await ready(c)
      const second = await createMember(db, c.w.org, { role: 'owner', name: 'Second Owner' })
      const sent = await c.w.send(c.w.victoria.id, c.tunde)
      const requestId = sent.round.sent?.requestId ?? ''
      const other = await contextFor(db, second.user, c.w.org)
      await Promise.all([
        settle(c.w.decideAs(c.owner, requestId, 'approve')),
        settle(c.w.decideAs(other, requestId, 'reject')),
      ])
      const [request] = await requestsOf(c)
      const [round] = await db
        .select({ status: openingBalances.status })
        .from(openingBalances)
        .where(eq(openingBalances.organizationId, c.w.org.id))
      const [books] = await db
        .select({ startedAt: booksSettings.startedAt, sentAt: booksSettings.openingSentAt })
        .from(booksSettings)
        .where(
          and(
            eq(booksSettings.organizationId, c.w.org.id),
            eq(booksSettings.entityId, c.w.victoria.id),
          ),
        )
      if (request?.status === 'approved') {
        expect(round?.status).toBe('posted')
        expect(books?.startedAt).not.toBeNull()
        expect(await entriesOf(c)).toHaveLength(1)
      } else {
        expect(request?.status).toBe('rejected')
        expect(round?.status).toBe('draft')
        expect(books?.startedAt).toBeNull()
        expect(books?.sentAt).toBeNull()
        expect(await entriesOf(c)).toHaveLength(0)
      }
    },
  )
})

describe('a receipt recorded as the round is sent', () => {
  it(
    'is either counted by the sent figures or refused by the freeze, never recorded and missed',
    T,
    async () => {
      const c = await committed(['A-02'], { oldSales: true })
      await ready(c, '5000000.00')
      const sub = c.subs[0] ?? ''
      const version = (await getOpenings(c.tunde, c.w.victoria.id)).version
      // A balanced round, whichever way the receipt falls: send re-works the lines out under its lock.
      const [receipt, sent] = await Promise.all([
        settle(c.receive(sub, '2000000.00', S)),
        settle(sendOpenings(c.tunde, { entityId: c.w.victoria.id, version, note: 'Old books' })),
      ])
      for (const r of [receipt, sent]) if (!r.ok) expect(deadlock(r.error)).toBe(false)
      if (!receipt.ok) {
        // The freeze won: the receipt is refused in the books' words and the send went through.
        expect(reasonOf(receipt.error)).toBe('books_before_start')
        expect(sent.ok).toBe(true)
        return
      }
      // The receipt won: the send either counted it (and is then balanced and approvable) or is
      // refused as unbalanced because the receipt moved the worked-out line past what was typed.
      if (sent.ok) {
        const decided = await settle(
          c.w.decideAs(c.owner, sent.value.round.sent?.requestId ?? '', 'approve'),
        )
        expect(decided.ok).toBe(true)
      } else {
        expect(reasonOf(sent.error)).toBe('not_balanced')
      }
    },
  )
})

describe('an approval and a live receipt', () => {
  it('leave the receipt posted once and every entry balanced after the catch-up', T, async () => {
    const c = await committed(['A-03'])
    await ready(c)
    const sub = c.subs[0] ?? ''
    const sent = await c.w.send(c.w.victoria.id, c.tunde)
    const requestId = sent.round.sent?.requestId ?? ''
    const [approved, receipt] = await Promise.all([
      settle(c.w.decideAs(c.owner, requestId, 'approve')),
      settle(c.receive(sub, '3000000.00', TODAY)),
    ])
    for (const r of [approved, receipt]) if (!r.ok) expect(deadlock(r.error)).toBe(false)
    expect(approved.ok).toBe(true)
    expect(receipt.ok).toBe(true)
    await runCatchUp(db, c.w.org.id, c.w.victoria.id)
    const sums = await db.execute<{ imbalance: string }>(sql`
      select coalesce(sum(l.debit - l.credit), 0)::text as imbalance
      from journal_entries e join journal_lines l on l.organization_id = e.organization_id
        and l.entry_id = e.id
      where e.organization_id = ${c.w.org.id} and e.entity_id = ${c.w.victoria.id}`)
    expect(sums.rows[0]?.imbalance).toBe('0.00')
    const posted = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from journal_entries
      where organization_id = ${c.w.org.id} and entity_id = ${c.w.victoria.id}
        and source_type = 'receipt'`)
    expect(posted.rows[0]?.n).toBe(1)
    const numbers = await db.execute<{ number: number }>(sql`
      select number from journal_entries where organization_id = ${c.w.org.id}
        and entity_id = ${c.w.victoria.id} order by number`)
    expect(numbers.rows.map((r) => r.number)).toEqual([1, 2])
  })
})

/** Victoria's books started on the pool: ready, sent by Tunde, approved by the owner, caught up. */
async function startedOnPool(c: Committed) {
  await ready(c)
  const sent = await c.w.send(c.w.victoria.id, c.tunde)
  await c.w.decideAs(c.owner, sent.round.sent?.requestId ?? '', 'approve')
  await runCatchUp(db, c.w.org.id, c.w.victoria.id)
}

describe('two Adjust presses at once', () => {
  it('open one adjustment and give both the same round, never a server error', T, async () => {
    const c = await committed()
    await startedOnPool(c)
    const results = await Promise.all([
      settle(adjustOpenings(c.tunde, c.w.victoria.id)),
      settle(adjustOpenings(c.tunde, c.w.victoria.id)),
    ])
    const rounds = results.map((r) => {
      if (!r.ok) throw r.error
      return r.value
    })
    expect(new Set(rounds.map((r) => r.id)).size).toBe(1)
    expect(rounds[0]).toMatchObject({ round: 2, status: 'draft' })
    const stored = await db
      .select({ round: openingBalances.round })
      .from(openingBalances)
      .where(
        and(
          eq(openingBalances.organizationId, c.w.org.id),
          eq(openingBalances.entityId, c.w.victoria.id),
        ),
      )
    expect(stored.map((r) => r.round).sort()).toEqual([1, 2])
  })
})

describe('receipts racing approvals, 50 rounds', () => {
  it('never deadlock, post every receipt once, and keep every entry balanced', T, async () => {
    const c = await committed(['A-03'])
    const sub = c.subs[0] ?? ''
    await ready(c)
    const prepaid = await accountIdOnPool(c, '1240')
    const equity = await accountIdOnPool(c, '3200')
    const rounds = 50
    for (let n = 1; n <= rounds; n++) {
      if (n > 1) {
        await adjustOpenings(c.tunde, c.w.victoria.id)
        await c.w.addLines(
          c.w.victoria.id,
          [
            { accountId: prepaid, side: 'debit', amount: `${n}.00` },
            { accountId: equity, side: 'credit', amount: `${n}.00` },
          ],
          c.tunde,
        )
      }
      const sent = await c.w.send(c.w.victoria.id, c.tunde)
      const [approved, receipt] = await Promise.all([
        settle(c.w.decideAs(c.owner, sent.round.sent?.requestId ?? '', 'approve')),
        settle(c.receive(sub, `${1000 + n}.00`, TODAY)),
      ])
      for (const r of [approved, receipt]) {
        if (!r.ok) expect(deadlock(r.error), `round ${n}`).toBe(false)
      }
      expect(approved.ok, `round ${n}`).toBe(true)
      expect(receipt.ok, `round ${n}`).toBe(true)
    }
    await runCatchUp(db, c.w.org.id, c.w.victoria.id)
    const counts = await db.execute<{ source: string; n: number }>(sql`
      select source_type::text as source, count(*)::int as n from journal_entries
      where organization_id = ${c.w.org.id} and entity_id = ${c.w.victoria.id}
      group by source_type order by source_type::text`)
    expect(counts.rows).toEqual([
      { source: 'opening_balance', n: rounds },
      { source: 'receipt', n: rounds },
    ])
    const unbalanced = await db.execute<{ id: string }>(sql`
      select e.id from journal_entries e join journal_lines l
        on l.organization_id = e.organization_id and l.entry_id = e.id
      where e.organization_id = ${c.w.org.id}
      group by e.id having sum(l.debit - l.credit) <> 0`)
    expect(unbalanced.rows).toEqual([])
  })
})

async function accountIdOnPool(c: Committed, code: string): Promise<string> {
  const result = await db.execute<{ id: string }>(sql`select id from ledger_accounts
    where organization_id = ${c.w.org.id} and code = ${code}`)
  const id = result.rows[0]?.id
  if (!id) throw new Error(`no ${code}`)
  return id
}
