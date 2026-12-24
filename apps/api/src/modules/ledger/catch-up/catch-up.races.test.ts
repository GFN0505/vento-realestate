import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { expectedAllocation } from '@/modules/payments/receipts-read'
import { TODAY } from '@/modules/sales/sales.test-world'
import { createUnits } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { companyLockKey } from '../books'
import { ledgerOf, START } from '../posting.test-world'
import { nextCandidates } from './candidates'
import { runToFinish } from './catch-up.committed.test-world'
import { AFTER, type CatchUpWorld, catchUpWorld } from './catch-up.test-world'
import { runCatchUp, runnerLockKey } from './run'

// The catch-up on real connections (Finance slice 3 plan §6, §9 "Catch-up" and "Races"): two
// runners never post a record twice; a live receipt waits for a batch in flight and then posts at
// once; a batch and twenty live receipts on twenty sales never deadlock; a runner whose batch is
// aborted mid-way loses nothing. Each test commits its own organization.

const T = { timeout: 120_000 }
const UNITS = Array.from({ length: 20 }, (_, i) => `R-${String(i + 1).padStart(2, '0')}`)

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

async function pidOf(tx: DbOrTx) {
  return (await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0]?.pid ?? 0
}

/** The backend waiting on a lock `holderPid` holds (10 s at most). */
async function blockedBy(holderPid: number): Promise<number> {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.execute<{ pid: number }>(sql`
      select pid from pg_stat_activity
      where wait_event_type = 'Lock' and ${holderPid}::int = any(pg_blocking_pids(pid))
      limit 1`)
    if (rows[0]) return rows[0].pid
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('nothing ever waited on the lock holder')
}

/** A committed world: one sale per new unit, each with a receipt after the start. */
async function committed(units: readonly string[]) {
  const made = await db.transaction(async (tx) => {
    const w = await catchUpWorld(tx)
    // Twenty more 3-bed terraces, priced by today's list like A-02.
    await createUnits(tx, w.org, w.vg, { type: w.t3, numbers: [...units], areaId: w.blocks.a.id })
    const sales: string[] = []
    for (const [i, unit] of units.entries()) {
      const sub = await w.offerOn(unit, i % 2 ? w.chidi.id : w.adaeze.id, START)
      await w.record(w.tunde.user, sub, '1000000.00', {
        receivedOn: AFTER(1 + (i % 5)),
        reference: `R-${i}`,
        email: false,
      })
      sales.push(sub)
    }
    await w.start()
    return { w, sales }
  })
  return made as { w: CatchUpWorld; sales: string[] }
}

const run = (w: CatchUpWorld, options = {}) => runCatchUp(db, w.org.id, w.victoria.id, options)

/** A receipt recorded live through the real service, on a committed connection. */
async function liveReceipt(w: CatchUpWorld, subscriptionId: string, reference: string) {
  const amount = '250000.00'
  return clientAs(db, w.tunde.user).client.finance.receipts.record({
    subscriptionId,
    amount,
    currency: 'NGN',
    receivedOn: TODAY,
    method: 'bank_transfer',
    collectionAccountId: w.wema,
    bankReference: reference,
    note: null,
    fx: null,
    expectedAllocation: await expectedAllocation(db, w.org.id, subscriptionId, amount, TODAY),
    duplicateOf: null,
    emailReceipt: false,
    requestKey: null,
  })
}

/** Each entry's posting key, and the numbers in order. */
async function posted(w: CatchUpWorld) {
  const entries = await ledgerOf(db, w.org.id, w.victoria.id)
  return {
    numbers: entries.map((e) => e.number),
    keys: new Set(entries.map((e) => `${e.rows[0]?.source_id}:${e.key}`)),
    count: entries.length,
  }
}

const consecutive = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

describe('two runners', () => {
  it('a runner that finds another mid-batch returns busy and posts nothing', T, async () => {
    const { w } = await committed(UNITS.slice(0, 3))
    const held = gate()
    const release = gate()
    const holder = db.transaction(async (h) => {
      await h.execute(sql`select pg_advisory_xact_lock(${runnerLockKey(w.org.id, w.victoria.id)})`)
      held.open()
      await release.opened
    })
    await held.opened
    expect(await run(w)).toMatchObject({ outcome: 'busy', posted: 0 })
    release.open()
    await holder
    expect((await posted(w)).count).toBe(0)
    expect(await runToFinish(w)).toBe('finished')
    expect((await posted(w)).count).toBe(3)
  })

  it('two runners at once post every record exactly once, numbered without a gap', T, async () => {
    const { w } = await committed(UNITS)
    const outcomes = await Promise.all([run(w, { batch: 3 }), run(w, { batch: 3 })])
    expect(outcomes.some((o) => o.outcome === 'finished')).toBe(true)
    expect(outcomes.reduce((t, o) => t + o.posted, 0)).toBe(20)
    const p = await posted(w)
    expect(p.numbers).toEqual(consecutive(20))
    expect(p.keys.size).toBe(20)
  })
})

describe('live postings and batches', () => {
  it('a live receipt waits for a batch in flight, then posts once', T, async () => {
    const { w, sales } = await committed(UNITS.slice(0, 1))
    const held = gate()
    const release = gate()
    let pid = 0
    // What a batch holds: the company's posting lock, exclusive.
    const batch = db.transaction(async (h) => {
      pid = await pidOf(h)
      await h.execute(sql`select pg_advisory_xact_lock(${companyLockKey(w.org.id, w.victoria.id)})`)
      held.open()
      await release.opened
    })
    await held.opened
    let done = false
    const live = liveReceipt(w, sales[0] ?? '', 'LIVE-1').then(() => {
      done = true
    })
    await blockedBy(pid)
    expect(done).toBe(false)
    release.open()
    await Promise.all([batch, live])
    expect((await posted(w)).count).toBe(1)
    await run(w)
    expect(await posted(w)).toMatchObject({ count: 2, numbers: [1, 2] })
  })

  it('a catch-up and twenty live receipts on twenty sales never deadlock', T, async () => {
    const { w, sales } = await committed(UNITS)
    const results = await Promise.allSettled([
      run(w, { batch: 2 }),
      ...sales.map((s, i) => liveReceipt(w, s, `LIVE-${i}`)),
    ])
    const failed = results.filter((r) => r.status === 'rejected')
    expect(failed).toEqual([])
    const p = await posted(w)
    expect(p.count).toBe(40)
    expect(p.numbers).toEqual(consecutive(40))
    expect(p.keys.size).toBe(40)
  })
})

describe('a runner killed mid-batch', () => {
  it(
    'loses nothing: what it posted rolls back, and every record posts once with no gap',
    T,
    async () => {
      const { w } = await committed(UNITS.slice(0, 5))
      const scope = {
        organizationId: w.org.id,
        entityId: w.victoria.id,
        startOn: START,
        lockedThrough: null,
      }
      const second = (await nextCandidates(db, scope, null, 2))[1]
      if (!second) throw new Error('no second candidate')
      const held = gate()
      const release = gate()
      let holderPid = 0
      // Holds the second record's posting key, so the runner stops inside its first batch, after
      // posting the first record, until it is killed.
      const holder = db.transaction(async (h) => {
        holderPid = await pidOf(h)
        const key = `ledger-key:${w.org.id}:${second.source}:${second.id}`
        await h.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`)
        held.open()
        await release.opened
      })
      await held.opened
      const killed = run(w, { batch: 10 }).catch((error: unknown) => error)
      const runnerPid = await blockedBy(holderPid)
      // Cancelled mid-statement: the batch's transaction aborts as it would on a crash or deploy
      // (a terminated backend would also drop the pool's connection under the test runner).
      await db.execute(sql`select pg_cancel_backend(${runnerPid}::int)`)
      release.open()
      await holder
      await killed
      await run(w)
      const p = await posted(w)
      expect(p.numbers).toEqual(consecutive(5))
      expect(p.keys.size).toBe(5)
    },
  )
})
