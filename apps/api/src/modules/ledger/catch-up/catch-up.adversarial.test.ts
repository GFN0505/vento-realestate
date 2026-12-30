import { addDays, Decimal, monthLockedMessage } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor, startBooks } from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { throwingDb } from '@/test/throwing-db'
import { ledgerOf, monthEndOf, START } from '../posting.test-world'
import { post, startCatchUp, unfinishedCatchUps } from '../seam'
import { countCandidates, nextCandidates } from './candidates'
import { AFTER, type CatchUpWorld, catchUpWorld } from './catch-up.test-world'
import { resumeCatchUp } from './resume'
import { runCatchUp } from './run'

// Gaps hunted in the catch-up (Finance slice 3 plan §6, §9): same-day ties, a reversal dated
// before its original, the Lagos day boundary, the seek bound, every stop reason and a second bad
// record after a resume, progress that only moves forward, a kill at every batch boundary
// including the finish, the books not started, and organizations kept apart.

const run = (w: CatchUpWorld, options = {}) => runCatchUp(w.tx, w.org.id, w.victoria.id, options)
const scopeOf = (w: CatchUpWorld) => ({
  organizationId: w.org.id,
  entityId: w.victoria.id,
  startOn: START,
  lockedThrough: null,
})
const sourceIds = async (tx: DbOrTx, w: CatchUpWorld) =>
  (await ledgerOf(tx, w.org.id)).map((e) => e.rows[0]?.source_id)

/** SQL that needs triggers off (backdating what the guards keep append-only). */
async function quietly(tx: DbOrTx, statement: ReturnType<typeof sql>) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(statement)
  await tx.execute(sql`set local session_replication_role = origin`)
}

async function saleWith(w: CatchUpWorld, unit: string, contact: string) {
  return w.offerOn(unit, contact, START)
}

describe('ordering', () => {
  it('posts same-day receipts in the order they were recorded', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const a = await saleWith(w, 'A-02', w.adaeze.id)
      const b = await saleWith(w, 'A-03', w.chidi.id)
      const first = await w.record(w.tunde.user, a, '1000000.00', {
        receivedOn: AFTER(3),
        reference: 'S-1',
      })
      const second = await w.record(w.tunde.user, b, '2000000.00', {
        receivedOn: AFTER(3),
        reference: 'S-2',
      })
      const third = await w.record(w.tunde.user, a, '3000000.00', {
        receivedOn: AFTER(3),
        reference: 'S-3',
      })
      await w.start()
      await run(w, { batch: 1 })
      expect(await sourceIds(tx, w)).toEqual([
        first.receipt.id,
        second.receipt.id,
        third.receipt.id,
      ])
    }))

  it('posts a receipt received today and reversed today as recorded, then reversed', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const a = await saleWith(w, 'A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, a, '1000000.00', { receivedOn: AFTER(30) })
      await w.reverse(r.receipt.id)
      await w.start()
      await run(w)
      const entries = await ledgerOf(tx, w.org.id)
      expect(entries.map((e) => [e.key, e.number])).toEqual([
        ['receipt:recorded', 1],
        ['receipt:reversed', 2],
      ])
      expect(entries[1]?.reverses).toBe(entries[0]?.id)
    }))

  it('posts the original first when its reversal sorts earlier than it', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const a = await saleWith(w, 'A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, a, '1000000.00', { receivedOn: AFTER(20) })
      await w.reverse(r.receipt.id)
      // Backdated: the reversal's Lagos day is before the receipt's day.
      await quietly(
        tx,
        sql`update receipt_reversals set created_at = ${`${AFTER(10)}T09:00:00Z`}::timestamptz
          where organization_id = ${w.org.id} and receipt_id = ${r.receipt.id}`,
      )
      await w.start()
      const keys = await nextCandidates(tx, scopeOf(w), null, 10)
      expect(keys.map((k) => [k.event, k.entryDate])).toEqual([
        ['reversed', AFTER(10)],
        ['recorded', AFTER(20)],
      ])
      expect(await run(w)).toMatchObject({ outcome: 'finished' })
      const entries = await ledgerOf(tx, w.org.id)
      expect(entries.map((e) => [e.key, e.entryDate])).toEqual([
        ['receipt:recorded', AFTER(20)],
        ['receipt:reversed', AFTER(10)],
      ])
      expect(entries[1]?.reverses).toBe(entries[0]?.id)
    }))

  it('dates a reversal by its Lagos day: 23:30 UTC is the next day, 22:30 UTC is the same day', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const a = await saleWith(w, 'A-02', w.adaeze.id)
      const b = await saleWith(w, 'A-03', w.chidi.id)
      const late = await w.record(w.tunde.user, a, '1000000.00', {
        receivedOn: AFTER(2),
        reference: 'L',
      })
      const early = await w.record(w.tunde.user, b, '1000000.00', {
        receivedOn: AFTER(2),
        reference: 'E',
      })
      await w.reverse(late.receipt.id)
      await w.reverse(early.receipt.id)
      const at = (id: string, utc: string) =>
        quietly(
          tx,
          sql`update receipt_reversals set created_at = ${utc}::timestamptz
            where organization_id = ${w.org.id} and receipt_id = ${id}`,
        )
      await at(late.receipt.id, `${AFTER(10)}T23:30:00Z`)
      await at(early.receipt.id, `${AFTER(10)}T22:30:00Z`)
      await w.start()
      await run(w)
      const dates = new Map(
        (await ledgerOf(tx, w.org.id))
          .filter((e) => e.key === 'receipt:reversed')
          .map((e) => [e.rows[0]?.source_id, e.entryDate]),
      )
      expect(dates.get(late.receipt.id)).toBe(AFTER(11))
      expect(dates.get(early.receipt.id)).toBe(AFTER(10))
    }))

  it('posts a record that slipped behind the seek bound, without waiting for the end to pick it up', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const a = await saleWith(w, 'A-02', w.adaeze.id)
      await w.record(w.tunde.user, a, '1000000.00', { receivedOn: AFTER(2), reference: 'BEHIND' })
      await w.record(w.tunde.user, a, '1000000.00', { receivedOn: AFTER(12), reference: 'AHEAD' })
      await w.start()
      await tx.execute(sql`update books_settings set catch_up_through = ${AFTER(10)}::date
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      expect(await run(w)).toMatchObject({ outcome: 'finished', posted: 2 })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.entryDate).sort()).toEqual([
        AFTER(2),
        AFTER(12),
      ])
      expect(await w.progress()).toMatchObject({ done: 2, total: 2, through: AFTER(12) })
    }))

  it('posts a receipt on the 31st and the 1st of the next month on their own days', () =>
    withRollback(async (tx) => {
      // From today's date, whatever it is: this month's first day, the day before, and the books
      // started the day before that (START, a month back, can fall on either day).
      const first = `${TODAY.slice(0, 8)}01`
      const last = addDays(first, -1)
      const startOn = addDays(last, -1)
      const w = await catchUpWorld(tx)
      const a = await w.offerOn('A-02', w.adaeze.id, startOn)
      await w.record(w.tunde.user, a, '1000000.00', { receivedOn: last, reference: 'M1' })
      await w.record(w.tunde.user, a, '1000000.00', { receivedOn: first, reference: 'M2' })
      await startBooks(tx, w.org, w.victoria.id, { startOn })
      await run(w)
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.entryDate)).toEqual([last, first])
    }))
})

describe('a record on a closed month or an archived account', () => {
  it('stops on a receipt dated in a closed month, in the words a person would get', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const a = await saleWith(w, 'A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, a, '1000000.00', { receivedOn: AFTER(2) })
      await w.start()
      await setLockForTest(tx, w.org, w.victoria.id, monthEndOf(AFTER(2)))
      expect(await run(w)).toMatchObject({ outcome: 'stopped', posted: 0 })
      const stop = (await w.progress())?.stop
      expect(stop).toMatchObject({ sourceId: r.receipt.id, label: `receipt ${r.receipt.number}` })
      expect(stop).toMatchObject({
        code: 'books_locked',
        // The spec's words, with the receipt's own date ("<Month> is locked for …").
        message: monthLockedMessage('Victoria Gardens Dev. Ltd', AFTER(2), monthEndOf(AFTER(2))),
      })
      expect(stop?.message).not.toBe('')
      expect(await ledgerOf(tx, w.org.id)).toEqual([])
    }))

  it('stops on an archived account and names it as archived', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const a = await saleWith(w, 'A-02', w.adaeze.id)
      await w.record(w.tunde.user, a, '1000000.00', { receivedOn: AFTER(2) })
      await w.start()
      await quietly(
        tx,
        sql`update ledger_accounts set archived_at = now(), archived_by_user_id = ${w.org.owner.id}
          where organization_id = ${w.org.id} and collection_account_id = ${w.wema}`,
      )
      expect(await run(w)).toMatchObject({ outcome: 'stopped', posted: 0 })
      expect((await w.progress())?.stop).toMatchObject({
        code: 'ledger_account_archived',
        message: expect.stringContaining('Wema Bank ··6789 is archived'),
      })
    }))

  it('carries on through a refund due and its payment once the deposit’s account is fixed', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sale = await w.paidSale('C-01')
      const { refundId } = await w.endWithRefund(sale, 'cancelled')
      await w.pay(w.tunde.user, refundId, '1000000.00')
      await w.start()
      await w.switchBank(w.wema, false)
      // The deposit receipt comes first (rank 1) and is the stop; fix, then the refund due, etc.
      expect(await run(w)).toMatchObject({ outcome: 'stopped' })
      expect((await w.progress())?.stop?.label).toMatch(/^receipt RCT-/)
      await w.switchBank(w.wema, true)
      expect(await run(w)).toMatchObject({ outcome: 'finished' })
    }))

  it('stops on a refund payment whose bank account is off, naming the sale', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sale = await w.paidSale('C-01')
      const { refundId } = await w.endWithRefund(sale, 'cancelled')
      await w.pay(w.tunde.user, refundId, '1000000.00')
      await w.start()
      // The deposit and the refund due post; the payment (rank 3) meets the account switched off.
      const ctx = { organizationId: w.org.id, userId: null, name: 'System' }
      for (const key of await nextCandidates(tx, scopeOf(w), null, 2)) await post(tx, ctx, key)
      await w.switchBank(w.wema, false)
      expect(await run(w)).toMatchObject({ outcome: 'stopped' })
      expect((await w.progress())?.stop).toMatchObject({
        source: 'refund_payment',
        code: 'account_off',
      })
      expect((await w.progress())?.stop?.label).toMatch(/^a refund payment on SUB-/)
    }))
})

describe('a stop and what comes after it', () => {
  async function twoBad(w: CatchUpWorld) {
    const first = await saleWith(w, 'A-02', w.adaeze.id)
    const bad1 = await w.record(w.tunde.user, first, '1000000.00', { receivedOn: AFTER(2) })
    const fx = await w.offerOn('A-03', w.chidi.id, START, { fx: { rate: '1960.000000' } })
    const bad2 = await w.record(w.tunde.user, fx, '1000.00', {
      ...w.gbp('1960.000000', AFTER(4)),
      receivedOn: AFTER(4),
    })
    await w.record(w.tunde.user, first, '500000.00', { receivedOn: AFTER(6), reference: 'GOOD' })
    await w.start()
    const wema = await w.switchBank(w.wema, false)
    const gbp = await w.switchBank(w.vgGbp, false)
    return { bad1, bad2, wema, gbp }
  }

  it('stops on a second bad record after a resume, and audits each stop once', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const { bad1, bad2 } = await twoBad(w)
      expect(await run(w)).toMatchObject({ outcome: 'stopped', posted: 0 })
      expect((await w.progress())?.stop?.sourceId).toBe(bad1.receipt.id)
      await w.switchBank(w.wema, true)
      expect(await run(w)).toMatchObject({ outcome: 'stopped', posted: 1 })
      expect(await w.progress()).toMatchObject({ done: 1, finished: false })
      expect((await w.progress())?.stop?.sourceId).toBe(bad2.receipt.id)
      expect(await run(w)).toMatchObject({ outcome: 'stopped', posted: 0 })
      const stops = (await w.catchUpAudits()).filter(
        (a) => a.action === 'finance.books.catch_up_stopped',
      )
      expect(stops).toHaveLength(2)
      await w.switchBank(w.vgGbp, true)
      expect(await run(w)).toMatchObject({ outcome: 'finished', posted: 2 })
      expect(await w.progress()).toMatchObject({ done: 3, total: 3, stopped: false, stop: null })
    }))

  it('keeps the first stop on the row until a run gets past it', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const { bad1 } = await twoBad(w)
      await run(w)
      await run(w)
      await run(w)
      expect((await w.progress())?.stop?.sourceId).toBe(bad1.receipt.id)
      expect(
        (await w.catchUpAudits()).filter((a) => a.action === 'finance.books.catch_up_stopped'),
      ).toHaveLength(1)
    }))

  it('Try again on a stopped catch-up that is still broken stops again on the same record', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const { bad1 } = await twoBad(w)
      await run(w)
      const ctx = await contextFor(tx, w.tunde.user, w.org)
      let started: Promise<unknown> = Promise.resolve()
      await resumeCatchUp(ctx, w.victoria.id, (db, org, entity) => {
        started = runCatchUp(db, org, entity)
        return started as ReturnType<typeof startCatchUp>
      })
      await started
      expect((await w.progress())?.stop?.sourceId).toBe(bad1.receipt.id)
      expect(await w.catchUpAudits()).toHaveLength(1)
    }))

  it('lets a live reversal of an earlier receipt through while the catch-up is stopped', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await saleWith(w, 'A-02', w.adaeze.id)
      const ok = await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: AFTER(1) })
      await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: AFTER(3), reference: 'X' })
      await w.start()
      await w.switchBank(w.wema, false)
      await run(w)
      await w.switchBank(w.wema, true)
      await w.reverse(ok.receipt.id)
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.key)).toEqual([
        'receipt:recorded',
        'receipt:reversed',
      ])
      expect(await run(w)).toMatchObject({ outcome: 'finished', posted: 1 })
    }))
})

describe('progress', () => {
  it('lifts a total that came out too low, so done meets it at the finish', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await saleWith(w, 'A-02', w.adaeze.id)
      for (const [i, day] of [2, 3, 4, 5].entries()) {
        await w.record(w.tunde.user, sub, '100000.00', {
          receivedOn: AFTER(day),
          reference: `T${i}`,
        })
      }
      await w.start()
      await tx.execute(sql`update books_settings set catch_up_total = 1, catch_up_started_at = now()
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await run(w, { batch: 2 })
      expect(await w.progress()).toMatchObject({ done: 4, total: 4, finished: true })
    }))

  it('finishes with done equal to a total that was higher than what was left', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await saleWith(w, 'A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, '100000.00', { receivedOn: AFTER(2) })
      await w.start()
      await tx.execute(sql`update books_settings set catch_up_total = 5, catch_up_started_at = now()
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
      await run(w)
      expect(await w.progress()).toMatchObject({ done: 5, total: 5, finished: true })
    }))

  it('counts the records itself when the approval left no total', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await saleWith(w, 'A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, '100000.00', { receivedOn: AFTER(2), reference: 'A' })
      await w.record(w.tunde.user, sub, '100000.00', { receivedOn: AFTER(3), reference: 'B' })
      await w.start()
      expect((await w.progress())?.total).toBeNull()
      await run(w, { batch: 1 })
      expect(await w.progress()).toMatchObject({ done: 2, total: 2 })
    }))

  it('refuses to move done down or to clear the finish once the catch-up is done', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await saleWith(w, 'A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, '100000.00', { receivedOn: AFTER(2) })
      await w.start()
      await run(w)
      const where = sql`where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`
      await expect(
        tx.transaction((t) => t.execute(sql`update books_settings set catch_up_done = 0 ${where}`)),
      ).rejects.toThrow()
      await expect(
        tx.transaction((t) =>
          t.execute(sql`update books_settings set catch_up_finished_at = null ${where}`),
        ),
      ).rejects.toThrow()
      expect(await w.progress()).toMatchObject({ done: 1, finished: true })
    }))
})

/** A database whose nth transaction does its work and then dies before it commits. */
function killing(
  db: DbOrTx,
  nth: number,
  dies: Error = new Error('the process died before commit'),
) {
  let n = 0
  return new Proxy(db, {
    get(target, property, receiver) {
      if (property !== 'transaction') return Reflect.get(target, property, receiver)
      return async (fn: (t: DbOrTx) => Promise<unknown>) => {
        const mine = ++n
        const transaction = Reflect.get(target, 'transaction', target).bind(target)
        return transaction(async (t: DbOrTx) => {
          const out = await fn(t)
          if (mine === nth) throw dies
          return out
        })
      }
    },
  }) as DbOrTx
}

describe('a kill at every batch boundary', () => {
  it('posts every record once, numbers them without a gap and finishes once, wherever it dies', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await saleWith(w, 'A-02', w.adaeze.id)
      for (const day of [2, 3, 4]) {
        await w.record(w.tunde.user, sub, '100000.00', {
          receivedOn: AFTER(day),
          reference: `K${day}`,
        })
      }
      await w.start()
      // Batches of one: three posting batches and the finishing one. Each run is its own savepoint
      // so the world can be reused: what the killed run did is rolled back with it.
      for (const nth of [1, 2, 3, 4]) {
        await tx
          .transaction(async (round) => {
            await runCatchUp(killing(round, nth), w.org.id, w.victoria.id, { batch: 1 }).catch(
              () => null,
            )
            expect(await run({ ...w, tx: round } as CatchUpWorld, { batch: 1 })).toMatchObject({
              outcome: 'finished',
            })
            const entries = await ledgerOf(round, w.org.id)
            expect(entries.map((e) => e.number)).toEqual([1, 2, 3])
            expect(new Set(entries.map((e) => e.rows[0]?.source_id)).size).toBe(3)
            expect(await w.progress(round)).toMatchObject({ done: 3, total: 3, finished: true })
            const caught = (await w.catchUpAudits(round)).filter(
              (a) => a.action === 'finance.books.caught_up',
            )
            expect(caught).toHaveLength(1)
            throw new RollbackRound()
          })
          .catch((error: unknown) => {
            if (!(error instanceof RollbackRound)) throw error
          })
      }
    }))
})

class RollbackRound extends Error {}

describe('a transient database error', () => {
  // A deadlock victim or a dropped connection is the database's trouble, not the record's: the
  // runner retries a temporary failure in a fresh transaction and stores no stop for it.
  it('does not stop on a record because its transaction was a deadlock victim', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await saleWith(w, 'A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, '100000.00', { receivedOn: AFTER(2) })
      await w.start()
      const victim = Object.assign(new Error('deadlock detected'), { code: '40P01' })
      await tx
        .transaction(async (round) => {
          await runCatchUp(killing(round, 1, victim), w.org.id, w.victoria.id, { batch: 1 }).catch(
            () => null,
          )
          const p = await w.progress(round)
          expect(p?.stopped).toBe(false)
          throw new RollbackRound()
        })
        .catch((error: unknown) => {
          if (!(error instanceof RollbackRound)) throw error
        })
    }))
})

describe('before the books start', () => {
  it('posts nothing for any key, and a reversal does not post its original', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await saleWith(w, 'A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: AFTER(2) })
      await w.reverse(r.receipt.id)
      const ctx = { organizationId: w.org.id, userId: null, name: 'System' }
      for (const key of [
        { source: 'receipt', id: r.receipt.id, event: 'recorded' },
        { source: 'receipt', id: r.receipt.id, event: 'reversed' },
      ] as const) {
        expect(await post(tx, ctx, key)).toEqual({ outcome: 'not_started' })
      }
      expect(await ledgerOf(tx, w.org.id)).toEqual([])
      expect(await run(w)).toEqual({ outcome: 'not_started', posted: 0, batches: 1 })
      expect(await w.progress()).toBeUndefined()
    }))

  it('lists no company for the cron until its books start, and not once it has finished', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const mine = async () =>
        (await unfinishedCatchUps(tx)).filter((c) => c.organizationId === w.org.id)
      expect(await mine()).toEqual([])
      await w.start()
      expect(await mine()).toEqual([{ organizationId: w.org.id, entityId: w.victoria.id }])
      await run(w)
      expect(await mine()).toEqual([])
    }))

  it('keeps a stopped company on the cron’s list', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await saleWith(w, 'A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: AFTER(2) })
      await w.start()
      await w.switchBank(w.wema, false)
      await run(w)
      const mine = (await unfinishedCatchUps(tx)).filter((c) => c.organizationId === w.org.id)
      expect(mine).toHaveLength(1)
    }))

  it('never rejects when it can’t reach the database', async () => {
    expect(await startCatchUp(throwingDb(), 'org', 'entity')).toBeNull()
  })
})

describe('organizations and companies kept apart', () => {
  it('posts one organization’s records and leaves another’s untouched', () =>
    withRollback(async (tx) => {
      const a = await catchUpWorld(tx)
      const b = await catchUpWorld(tx)
      for (const w of [a, b]) {
        const sub = await saleWith(w, 'A-02', w.adaeze.id)
        await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: AFTER(2) })
        await w.start()
      }
      expect(await countCandidates(tx, scopeOf(b))).toBe(1)
      expect(await run(a)).toMatchObject({ outcome: 'finished', posted: 1 })
      expect(await ledgerOf(tx, b.org.id)).toEqual([])
      expect(await b.progress()).toMatchObject({ done: 0, finished: false, stopped: false })
      expect(await runCatchUp(tx, a.org.id, b.victoria.id)).toMatchObject({
        outcome: 'not_started',
        posted: 0,
      })
      expect(await ledgerOf(tx, b.org.id)).toEqual([])
      expect(await run(b)).toMatchObject({ posted: 1 })
      expect(await ledgerOf(tx, a.org.id)).toHaveLength(1)
    }))

  it('never offers another organization’s records as candidates', () =>
    withRollback(async (tx) => {
      const a = await catchUpWorld(tx)
      const b = await catchUpWorld(tx)
      const sub = await saleWith(b, 'A-02', b.adaeze.id)
      await b.record(b.tunde.user, sub, '1000000.00', { receivedOn: AFTER(2) })
      await b.start()
      await a.start()
      expect(await countCandidates(tx, scopeOf(a))).toBe(0)
      // The same company id under the wrong organization finds nothing either.
      expect(await countCandidates(tx, { ...scopeOf(a), entityId: b.victoria.id })).toBe(0)
    }))
})

describe('reversals', () => {
  it('a reversal of a covered receipt made before the approval posts reversed_covered in the catch-up', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await saleWith(w, 'A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: START })
      await w.reverse(r.receipt.id)
      await w.start()
      expect(await run(w)).toMatchObject({ outcome: 'finished', posted: 1 })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.key)).toEqual(['receipt:reversed_covered'])
    }))

  it('every posted entry balances to zero across the whole run', () =>
    withRollback(async (tx) => {
      const w = await catchUpWorld(tx)
      const sub = await saleWith(w, 'A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1234567.89', { receivedOn: AFTER(2) })
      await w.record(w.tunde.user, sub, '0.01', { receivedOn: AFTER(3), reference: 'PENNY' })
      await w.reverse(r.receipt.id)
      await w.start()
      await run(w)
      for (const e of await ledgerOf(tx, w.org.id)) {
        const net = e.rows.reduce((t, l) => t.plus(l.debit).minus(l.credit), new Decimal(0))
        expect(net.toFixed(2)).toBe('0.00')
      }
    }))
})
