import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { createMemoryTransport } from '@/email/transports/memory'
import { memoryIo } from '@/platform/cli/io'
import { runCommand } from '@/platform/cli/run'
import { clientAs } from '@/test/router-client'
import { startCatchUp } from '../seam'
import {
  committedWorld,
  consecutive,
  failures,
  gate,
  ledgerSummary,
  liveReceipt,
  liveReverse,
  runToFinish,
  sleep,
  unitNames,
} from './catch-up.committed.test-world'
import { type CatchUpWorld, catchUpWorld } from './catch-up.test-world'
import { runCatchUp, runnerLockKey } from './run'

// The catch-up against live work on real connections (Finance slice 3 plan §6 "Locking, races and
// the catch-up", §9 "Races"): a cron run beside an in-process run, several runners at once,
// progress read while it moves, live reversals, a company's chart changing under it, a bank
// account switched off mid-run. No deadlock, no record twice, no gap in the numbers.

const T = { timeout: 120_000 }
const run = (w: CatchUpWorld, options = {}) => runCatchUp(db, w.org.id, w.victoria.id, options)
const deadlock = (messages: string[]) => messages.filter((m) => /deadlock|40P01/i.test(m))

type Progress = { done: number; total: number | null; through: string | null; finished: boolean }
async function progressOf(w: CatchUpWorld) {
  const { rows } = await db.execute<Progress>(sql`select catch_up_done as done,
      catch_up_total as total, catch_up_through::text as through,
      catch_up_finished_at is not null as finished, catch_up_stop as stop
    from books_settings where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
  return rows[0] as Progress & { stop: { code?: string } | null }
}

describe('a cron run and an in-process run', () => {
  it(
    'the cron counts a company mid-run as running elsewhere and posts nothing for it',
    T,
    async () => {
      const { w } = await committedWorld(unitNames(3))
      const held = gate()
      const release = gate()
      const holder = db.transaction(async (h) => {
        await h.execute(
          sql`select pg_advisory_xact_lock(${runnerLockKey(w.org.id, w.victoria.id)})`,
        )
        held.open()
        await release.opened
      })
      await held.opened
      const io = memoryIo([])
      const code = await runCommand('finance', ['catch-up'], {
        db,
        io,
        operator: 'cron@api-1',
        mailer: createMemoryTransport(),
        now: () => new Date(),
        scheduled: true,
      })
      expect(code).toBe(0)
      expect(io.output.at(-1)).toMatch(/Running elsewhere: [1-9]\d*\./)
      expect((await ledgerSummary(w)).entries).toHaveLength(0)
      release.open()
      await holder
      expect(await runToFinish(w)).toBe('finished')
      expect((await ledgerSummary(w)).entries).toHaveLength(3)
    },
  )

  it(
    'three in-process starts share one run, and with a cron-style run post each record once',
    T,
    async () => {
      const { w } = await committedWorld(unitNames(12))
      const starts = [
        startCatchUp(db, w.org.id, w.victoria.id, { batch: 2 }),
        startCatchUp(db, w.org.id, w.victoria.id, { batch: 3 }),
        startCatchUp(db, w.org.id, w.victoria.id, { batch: 1 }),
      ]
      // De-duplicated per company in the process (PR 3): one runner, not three racing the lock.
      expect(new Set(starts).size).toBe(1)
      const [inProcess, cron] = await Promise.all([starts[0], run(w, { batch: 4 })])
      expect(inProcess).not.toBeNull()
      expect((inProcess?.posted ?? 0) + cron.posted).toBe(12)
      const s = await ledgerSummary(w)
      expect(s.numbers).toEqual(consecutive(12))
      expect(new Set(s.keys).size).toBe(12)
      expect(await progressOf(w)).toMatchObject({ done: 12, total: 12, finished: true })
    },
  )

  it('a stop met by two runners at once is recorded once', T, async () => {
    const { w } = await committedWorld(unitNames(4))
    await db.execute(sql`update ledger_account_companies set switched_off_at = now(),
        switched_off_by_user_id = ${w.org.owner.id}
      where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
        and account_id = (select id from ledger_accounts where organization_id = ${w.org.id}
          and collection_account_id = ${w.wema})`)
    const outcomes = await Promise.all([run(w), run(w), run(w)])
    expect(outcomes.some((o) => o.outcome === 'stopped')).toBe(true)
    const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n from audit_events
      where organization_id = ${w.org.id} and action = 'finance.books.catch_up_stopped'`)
    expect(rows[0]?.n).toBe(1)
  })
})

describe('progress while it runs', () => {
  it('only moves forward, and done equals total at the finish', T, async () => {
    const { w, sales } = await committedWorld(unitNames(15))
    const seen: Progress[] = []
    let running = true
    const poll = (async () => {
      while (running) {
        const p = await progressOf(w)
        if (p) seen.push(p)
        await sleep(5)
      }
    })()
    const live = sales.slice(0, 5).map((s, i) => liveReceipt(w, s, `PG-${i}`))
    const out = await run(w, { batch: 2 })
    await Promise.all(live)
    running = false
    await poll
    expect(out.outcome).toBe('finished')
    const dones = seen.map((p) => p.done)
    expect(dones).toEqual([...dones].sort((a, b) => a - b))
    const totals = seen.map((p) => p.total ?? 0)
    expect(totals).toEqual([...totals].sort((a, b) => a - b))
    const throughs = seen.map((p) => p.through ?? '')
    expect(throughs).toEqual([...throughs].sort())
    expect(seen.some((p) => p.done > 0 && !p.finished)).toBe(true)
    const last = await progressOf(w)
    expect(last).toMatchObject({ finished: true })
    expect(last?.done).toBe(last?.total)
  })
})

describe('live reversals and refunds while it runs', () => {
  it(
    'reversals of records the catch-up has not reached post original then mirror, once each',
    T,
    async () => {
      const { w, receiptIds } = await committedWorld(unitNames(10))
      const targets = receiptIds.slice(4)
      const results = await Promise.allSettled([
        run(w, { batch: 2 }),
        ...targets.map((id) => liveReverse(w, id)),
      ])
      expect(failures(results)).toEqual([])
      await run(w)
      const s = await ledgerSummary(w)
      expect(s.entries).toHaveLength(10 + targets.length)
      expect(new Set(s.keys).size).toBe(10 + targets.length)
      expect(s.numbers).toEqual(consecutive(10 + targets.length))
      expect(s.unbalanced).toBe(0)
      for (const id of targets) {
        const keys = s.entries.filter((e) => e.rows[0]?.source_id === id).map((e) => e.key)
        expect(keys.sort()).toEqual(['receipt:recorded', 'receipt:reversed'])
      }
      const last = await progressOf(w)
      expect(last).toMatchObject({ finished: true })
      expect(last?.done).toBe(last?.total)
    },
  )
})

describe('a refund paid live while its sale is still being caught up', () => {
  it(
    'posts the deposit, the refund due and the payment once each, in one numbering',
    T,
    async () => {
      const { w, refundId } = await db.transaction(async (tx) => {
        const w = await catchUpWorld(tx)
        const sale = await w.paidSale('C-01')
        const { refundId } = await w.endWithRefund(sale, 'cancelled')
        await w.start()
        return { w, refundId }
      })
      const pay = () =>
        clientAs(db, w.tunde.user).client.finance.refunds.recordPayment(
          w.payInput(refundId, '1000000.00'),
        )
      const results = await Promise.allSettled([run(w, { batch: 1 }), pay()])
      expect(failures(results)).toEqual([])
      await run(w)
      const s = await ledgerSummary(w)
      expect(new Set(s.keys).size).toBe(s.keys.length)
      expect(s.numbers).toEqual(consecutive(s.numbers.length))
      expect(s.entries.map((e) => e.key).sort()).toEqual([
        'receipt:recorded',
        'refund:due',
        'refund_payment:paid',
      ])
      expect(s.unbalanced).toBe(0)
    },
  )
})

describe('the chart changing while it runs', () => {
  it('switching an account off and on and archiving another never deadlocks it', T, async () => {
    const { w } = await committedWorld(unitNames(12))
    const chart = clientAs(db, w.org.owner, { activeOrganizationId: w.org.id }).client.accounting
      .chart
    const { rows } = await db.execute<{ id: string }>(sql`
      select a.id from ledger_accounts a
      join ledger_account_companies c on c.organization_id = a.organization_id
        and c.account_id = a.id and c.entity_id = ${w.victoria.id}
      where a.organization_id = ${w.org.id} and a.collection_account_id is null
        and not exists (select 1 from ledger_posting_roles r
          where r.organization_id = a.organization_id and r.account_id = a.id)
        and not exists (select 1 from journal_lines l
          where l.organization_id = a.organization_id and l.account_id = a.id)
      order by a.code limit 2`)
    const [first, second] = rows
    if (!first || !second) throw new Error('no spare accounts')
    let version = 1
    const flips = (async () => {
      for (let i = 0; i < 6; i++) {
        await chart.switch({ id: first.id, entityId: w.victoria.id, on: false })
        await chart.switch({ id: first.id, entityId: w.victoria.id, on: true })
        const archived = await chart.archive({ id: second.id, version })
        const restored = await chart.restore({ id: second.id, version: archived.version })
        version = restored.version
      }
    })()
    const results = await Promise.allSettled([run(w, { batch: 2 }), flips])
    expect(failures(results)).toEqual([])
    expect(await run(w)).toMatchObject({ outcome: 'finished' })
    expect((await ledgerSummary(w)).numbers).toEqual(consecutive(12))
  })

  it(
    'a bank account switched off mid-run stops it cleanly, and it finishes after the fix',
    T,
    async () => {
      const { w } = await committedWorld(unitNames(20))
      const set = (on: boolean) =>
        db.execute(sql`update ledger_account_companies
        set switched_off_at = ${on ? null : sql`now()`},
          switched_off_by_user_id = ${on ? null : w.org.owner.id}
        where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}
          and account_id = (select id from ledger_accounts where organization_id = ${w.org.id}
            and collection_account_id = ${w.wema})`)
      const flip = (async () => {
        await sleep(40)
        await set(false)
      })()
      const [first] = await Promise.all([run(w, { batch: 1 }), flip])
      // Either it was quick enough to finish, or it stopped on the record in words.
      const p = await progressOf(w)
      if (first.outcome === 'stopped') {
        expect(p?.stop?.code).toBe('account_off')
        await set(true)
        expect(await run(w)).toMatchObject({ outcome: 'finished' })
      }
      const s = await ledgerSummary(w)
      expect(s.numbers).toEqual(consecutive(20))
      expect(new Set(s.keys).size).toBe(20)
      expect((await progressOf(w)).stop).toBeNull()
    },
  )
})

describe('a deadlock is never read as a bad record', () => {
  it(
    'keeps the lock order: a posting batch and a live receipt wait on the company lock, not each other',
    T,
    async () => {
      const { w, sales } = await committedWorld(unitNames(8))
      const results = await Promise.allSettled([
        run(w, { batch: 1 }),
        run(w, { batch: 1 }),
        ...sales.flatMap((s, i) => [liveReceipt(w, s, `LO-${i}`), liveReceipt(w, s, `LO2-${i}`)]),
      ])
      const messages = failures(results)
      expect(deadlock(messages)).toEqual([])
      expect(messages).toEqual([])
      await run(w)
      const p = await progressOf(w)
      expect(p.stop).toBeNull()
      expect((await ledgerSummary(w)).numbers).toEqual(consecutive(8 + 16))
    },
  )
})
