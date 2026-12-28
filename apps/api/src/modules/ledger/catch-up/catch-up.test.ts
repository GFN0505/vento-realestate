import { Decimal } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { postingLinks } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization, setOverride } from '@/test/factories'
import { ledgerOf, START, saleBalance } from '../posting.test-world'
import { post } from '../seam'
import { countCandidates, nextCandidates } from './candidates'
import { AFTER, type CatchUpWorld, catchUpWorld } from './catch-up.test-world'
import { resumeCatchUp } from './resume'
import { runCatchUp } from './run'

// The catch-up (Finance slice 3 plan §6, §9 "Catch-up"; decisions 0057 and 0064; owner Q4),
// through the real services: everything dated after the start posts once, in (date, rank) order,
// as System; reruns post nothing; a crashed batch leaves no gap or double; live postings during it
// post at once, a reversal of an unreached receipt posting the receipt first; a record it can't
// post stops it with the record and the words, and Try again after the fix finishes it.

const run = (w: CatchUpWorld, options = {}) => runCatchUp(w.tx, w.org.id, w.victoria.id, options)

/** Two receipts dated after the start (out of order), one on it, a reversal, a refund paid. */
async function mixed(w: CatchUpWorld) {
  const a = await w.offerOn('A-02', w.adaeze.id, START)
  const late = await w.record(w.tunde.user, a, '1000000.00', {
    receivedOn: AFTER(5),
    reference: 'R-LATE',
  })
  const b = await w.offerOn('A-03', w.chidi.id, START)
  const early = await w.record(w.tunde.user, b, '2000000.00', {
    receivedOn: AFTER(2),
    reference: 'R-EARLY',
  })
  const covered = await w.record(w.tunde.user, b, '500000.00', {
    receivedOn: START,
    reference: 'R-ON',
  })
  await w.reverse(late.receipt.id)
  const ended = await w.paidSale('C-01')
  const { refundId } = await w.endWithRefund(ended, 'cancelled')
  await w.pay(w.tunde.user, refundId, '1000000.00')
  return { a, b, late, early, covered, ended }
}

describe('the catch-up posts what happened since the start', () => {
  it('posts every record once in date and rank order, as System, then finishes', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const m = await mixed(w)
      expect(await ledgerOf(tx, w.org.id)).toEqual([])
      await w.start()
      expect(await run(w)).toMatchObject({ outcome: 'finished', posted: 6 })
      const entries = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entries.map((e) => [e.key, e.entryDate])).toEqual([
        ['receipt:recorded', AFTER(2)],
        ['receipt:recorded', AFTER(5)],
        ['receipt:recorded', TODAY],
        ['refund:due', TODAY],
        ['refund_payment:paid', TODAY],
        ['receipt:reversed', TODAY],
      ])
      expect(entries.map((e) => e.number)).toEqual([1, 2, 3, 4, 5, 6])
      expect(entries.every((e) => e.postedBy === null)).toBe(true)
      expect(entries[5]?.reverses).toBe(entries[1]?.id)
      const [onStart] = await tx
        .select({ outcome: postingLinks.outcome })
        .from(postingLinks)
        .where(eq(postingLinks.sourceId, m.covered.receipt.id))
      expect(onStart?.outcome).toBe('covered')
      expect(await saleBalance(tx, w.org.id, m.a, '2200')).toMatchObject({ ngn: '0.00' })
    }))

  it('keeps its progress on the books row and audits the finish once, as System', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await mixed(w)
      await w.start()
      await run(w)
      expect(await w.progress()).toMatchObject({
        total: 6,
        done: 6,
        through: TODAY,
        started: true,
        finished: true,
        stopped: false,
      })
      expect(await w.catchUpAudits()).toEqual([
        { action: 'finance.books.caught_up', actorName: 'System' },
      ])
    }))

  it('posts nothing on a second run, and burns no number', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await mixed(w)
      await w.start()
      await run(w)
      expect(await run(w)).toEqual({ outcome: 'finished', posted: 0, batches: 1 })
      expect(await ledgerOf(tx, w.org.id)).toHaveLength(6)
      expect(await w.catchUpAudits()).toHaveLength(1)
    }))

  it('posts in the same order in batches of two, moving forward each batch', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await mixed(w)
      await w.start()
      const out = await run(w, { batch: 2 })
      expect(out).toEqual({ outcome: 'finished', posted: 6, batches: 4 })
      const keys = (await ledgerOf(tx, w.org.id)).map((e) => e.key)
      expect(keys.at(-1)).toBe('receipt:reversed')
      expect(await w.progress()).toMatchObject({ done: 6, total: 6, finished: true })
    }))

  it('stops a batch at its time budget and carries on in the next', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await mixed(w)
      await w.start()
      expect(await run(w, { budgetMs: 0 })).toEqual({
        outcome: 'finished',
        posted: 6,
        batches: 7,
      })
    }))

  it('does nothing before the books start, and nothing for a company in another organization', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await mixed(w)
      expect(await run(w)).toMatchObject({ outcome: 'not_started', posted: 0 })
      await w.start()
      const other = await createOrganization(tx)
      expect(await runCatchUp(tx, other.id, w.victoria.id)).toMatchObject({
        outcome: 'not_started',
      })
      expect(await ledgerOf(tx, w.org.id)).toEqual([])
    }))

  it('posts only its own company: Parkview’s run leaves Victoria Gardens’ records alone', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await w.record(w.tunde.user, await w.offer('A-02', w.adaeze.id), '1000.00')
      // Starts Parkview's books; its receipt then posts live.
      const pv = await w.parkviewSaleWithFee()
      await w.record(w.tunde.user, pv, '29750000.00', { account: w.access })
      await w.start()
      expect(await runCatchUp(tx, w.org.id, w.parkview.id)).toMatchObject({ posted: 0 })
      expect(await ledgerOf(tx, w.org.id, w.victoria.id)).toEqual([])
      expect(await run(w)).toMatchObject({ outcome: 'finished', posted: 1 })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.entityId).sort()).toEqual(
        [w.parkview.id, w.victoria.id].sort(),
      )
    }))

  it('carries on when Accounting is switched off for the organization after the start', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await mixed(w)
      await w.start()
      await setOverride(tx, w.org, { kind: 'feature', key: 'finance.ledger', enabled: false })
      expect(await run(w)).toMatchObject({ outcome: 'finished', posted: 6 })
    }))
})

describe('a crash and a resume', () => {
  it('a batch that died mid-way posted nothing, and the next run posts each record once with no gap', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await mixed(w)
      await w.start()
      const scope = {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        startOn: START,
        lockedThrough: null,
      }
      const ctx = { organizationId: w.org.id, userId: null, name: 'System' }
      await tx
        .transaction(async (crashed) => {
          for (const key of await nextCandidates(crashed, scope, null, 3)) {
            await post(crashed, ctx, key)
          }
          throw new Error('the process died')
        })
        .catch(() => null)
      expect(await countCandidates(tx, scope)).toBe(6)
      await run(w, { batch: 2 })
      const entries = await ledgerOf(tx, w.org.id)
      expect(entries.map((e) => e.number)).toEqual([1, 2, 3, 4, 5, 6])
      const keys = entries.map((e) => `${e.rows[0]?.source_id}:${e.key}`)
      expect(new Set(keys).size).toBe(6)
    }))
})

describe('live postings during the catch-up', () => {
  it('a reversal of a receipt not reached yet posts the receipt, then mirrors it', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await w.offerOn('A-02', w.adaeze.id, START)
      const r = await w.record(w.tunde.user, sub, '3000000.00', { receivedOn: AFTER(3) })
      await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: AFTER(1), reference: 'R0' })
      await w.start()
      await w.reverse(r.receipt.id)
      const live = await ledgerOf(tx, w.org.id)
      expect(live.map((e) => [e.key, e.entryDate, e.reverses])).toEqual([
        ['receipt:recorded', AFTER(3), null],
        ['receipt:reversed', TODAY, live[0]?.id],
      ])
      // Posted early as System: the person reversing didn't record it.
      expect(live[0]?.postedBy).toBeNull()
      expect(await run(w)).toMatchObject({ outcome: 'finished', posted: 1 })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.key)).toEqual([
        'receipt:recorded',
        'receipt:reversed',
        'receipt:recorded',
      ])
    }))

  it('done meets the approval’s total even when a live reversal took a receipt off the list', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await w.offerOn('A-02', w.adaeze.id, START)
      const r = await w.record(w.tunde.user, sub, '3000000.00', { receivedOn: AFTER(3) })
      await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: AFTER(1), reference: 'R0' })
      await w.start()
      // As the approval (PR 3) will: the count of what's left, and the start of the catch-up.
      await tx.execute(sql`update books_settings
        set catch_up_total = 2, catch_up_started_at = now()
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await w.reverse(r.receipt.id)
      await run(w)
      expect(await w.progress()).toMatchObject({ total: 2, done: 2, finished: true })
    }))

  it('a receipt on or before the start still reverses fresh, and posts nothing else', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await w.offerOn('A-02', w.adaeze.id, START)
      const r = await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: START })
      await w.start()
      await w.reverse(r.receipt.id)
      expect((await ledgerOf(tx, w.org.id)).map((e) => [e.key, e.entryDate])).toEqual([
        ['receipt:reversed_covered', TODAY],
      ])
      expect(await run(w)).toMatchObject({ outcome: 'finished', posted: 0 })
    }))

  it('a refund due recorded during the catch-up counts the receipts, and 2200 clears once caught up', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await w.offerOn('A-02', w.adaeze.id, START)
      await w.record(w.tunde.user, sub, '5000000.00', { receivedOn: AFTER(4) })
      await w.start()
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      expect((await w.refundRow(refundId)).receivedNgn).toBe('5000000.00')
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.key)).toEqual(['refund:due'])
      await run(w)
      expect(await saleBalance(tx, w.org.id, sub, '2200')).toMatchObject({ ngn: '0.00' })
    }))
})

describe('a record the catch-up can’t post', () => {
  /** An earlier GBP receipt that posts, then a naira one on Wema, whose account is switched off. */
  async function blocked(w: CatchUpWorld) {
    const gbp = await w.offerOn('A-03', w.chidi.id, START, { fx: { rate: '1960.000000' } })
    await w.record(w.tunde.user, gbp, '1000.00', {
      ...w.gbp('1960.000000', AFTER(1)),
      receivedOn: AFTER(1),
    })
    const sub = await w.offerOn('A-02', w.adaeze.id, START)
    const naira = await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: AFTER(2) })
    await w.record(w.tunde.user, sub, '2000000.00', { receivedOn: AFTER(3), reference: 'R3' })
    await w.start()
    const account = await w.switchBank(w.wema, false)
    return { naira, account }
  }

  it('stops at it with the record and why, keeps what posted before it, and audits it once', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const { naira, account } = await blocked(w)
      expect(await run(w)).toMatchObject({ outcome: 'stopped', posted: 1 })
      const ref = naira.receipt.number
      expect(await w.progress()).toMatchObject({
        done: 1,
        stopped: true,
        finished: false,
        stop: {
          source: 'receipt',
          sourceId: naira.receipt.id,
          label: `receipt ${ref}`,
          code: 'account_off',
          message: `${account} is switched off for Victoria Gardens Dev. Ltd.`,
        },
      })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.lines[0])).toHaveLength(1)
      expect(await run(w)).toMatchObject({ outcome: 'stopped', posted: 0 })
      expect(await w.catchUpAudits()).toEqual([
        { action: 'finance.books.catch_up_stopped', actorName: 'System' },
      ])
    }))

  it('lets live receipts on other accounts carry on while it is stopped', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await blocked(w)
      await run(w)
      await w.paidSale('C-02', { fx: '1960.000000' })
      expect(await ledgerOf(tx, w.org.id)).toHaveLength(2)
    }))

  it('Try again after switching it back on finishes and clears the stop', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await blocked(w)
      await run(w)
      await w.switchBank(w.wema, true)
      const ctx = await contextFor(tx, w.tunde.user, w.org)
      let started: Promise<unknown> = Promise.resolve()
      const row = await resumeCatchUp(ctx, w.victoria.id, (db, org, entity) => {
        const p = runCatchUp(db, org, entity)
        started = p
        return p
      })
      expect(row.catchUp?.stopped?.label).toMatch(/^receipt RCT-/)
      await started
      expect(await w.progress()).toMatchObject({ done: 3, total: 3, finished: true, stop: null })
      const total = (await ledgerOf(tx, w.org.id)).reduce(
        (t, e) => t.plus(e.rows.reduce((s, r) => s.plus(r.debit).minus(r.credit), new Decimal(0))),
        new Decimal(0),
      )
      expect(total.toFixed(2)).toBe('0.00')
    }))

  it('names an unexpected failure without its details, and says support has been told', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await w.offerOn('A-02', w.adaeze.id, START)
      const r = await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: AFTER(2) })
      await w.start()
      // A role mapped to nothing: the builder's lines can't find their account.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`delete from ledger_posting_roles
        where organization_id = ${w.org.id} and role = 'contract_liability'`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect(await run(w)).toMatchObject({ outcome: 'stopped' })
      const ref = r.receipt.number
      expect((await w.progress())?.stop).toMatchObject({
        code: 'unexpected',
        message: `Something went wrong posting receipt ${ref}. Vento Real Estate support has been told.`,
      })
    }))
})

describe('Try again', () => {
  it('is refused before the books start, and NOT_FOUND for another organization’s company', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const ctx = await contextFor(tx, w.tunde.user, w.org)
      await expect(resumeCatchUp(ctx, w.victoria.id, async () => null)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'not_started' },
      })
      const other = await catchUpWorld(tx)
      await other.start()
      await expect(resumeCatchUp(ctx, other.victoria.id, async () => null)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('starts nothing once the catch-up has finished', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await w.start()
      await run(w)
      const ctx = await contextFor(tx, w.tunde.user, w.org)
      let calls = 0
      await resumeCatchUp(ctx, w.victoria.id, async () => {
        calls++
        return null
      })
      expect(calls).toBe(0)
    }))

  it('is NOT_FOUND for a member limited to another company', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      await w.start()
      const pvOnly = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const ctx = await contextFor(tx, pvOnly.user, w.org)
      let calls = 0
      const start = async () => {
        calls++
        return null
      }
      await expect(resumeCatchUp(ctx, w.victoria.id, start)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect(calls).toBe(0)
    }))
})
