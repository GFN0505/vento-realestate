import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { paystackFailure, scriptedGateway } from '@/integrations/paystack/scripted'
import { memoryIo } from '@/platform/cli/io'
import { runCommand } from '@/platform/cli/run'
import { withRollback } from '@/test/db'
import { backoffMinutes, MAX_TRIES, processDueEvents, processEvent } from './events'
import { eventOf, moneyWorld, paystackReceipts, transactionsOf } from './money.test-world'

// The sweep's event step (plan §2 rules 10–11, §9): oldest first, events Vento doesn't act on,
// mode mismatch, one bad event not stopping the rest, the backoff's steps, and the CLI command.

const T = { timeout: 120_000 }

const dueNow = (tx: DbOrTx, id: string, secondsAgo: number) =>
  tx.execute(sql`update provider_events
    set next_attempt_at = now() - make_interval(secs => ${secondsAgo}) where id = ${id}`)

async function receivedAt(tx: DbOrTx, id: string, secondsAgo: number) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update provider_events
    set received_at = now() - make_interval(secs => ${secondsAgo}) where id = ${id}`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

describe('the sweep’s event step', T, () => {
  it('takes the oldest event first, whatever order they were stored in', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const newer = w.transfer('2000.00')
      const older = w.transfer('1000.00')
      const newerId = await w.store(newer)
      const olderId = await w.store(older)
      await receivedAt(tx, newerId, 60)
      await receivedAt(tx, olderId, 3600)
      const deps = w.deps(w.answerBy(newer, older))
      const scope = { organizationId: w.org.id }
      expect(await processDueEvents(deps, { scope, limit: 1 })).toMatchObject({ verified: 1 })
      expect(await eventOf(tx, olderId)).toMatchObject({ status: 'verified' })
      expect(await eventOf(tx, newerId)).toMatchObject({ status: 'received', attempts: 0 })
      await processDueEvents(deps, { scope })
      expect((await paystackReceipts(tx, w.org.id)).map((r) => r.amount)).toEqual([
        '1000.00',
        '2000.00',
      ])
    }))

  it('marks refunds, disputes, transfers and identification events ignored, with no call', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const events = [
        'refund.processed',
        'refund.failed',
        'charge.dispute.create',
        'transfer.success',
        'customeridentification.success',
        'dedicatedaccount.assign.failed',
      ]
      const ids: string[] = []
      for (const event of events) ids.push(await w.store(w.transfer('1000.00'), { event }))
      for (const id of ids) await dueNow(tx, id, 1)
      const p = scriptedGateway()
      const run = await processDueEvents(w.deps(p), { scope: { organizationId: w.org.id } })
      expect(run).toMatchObject({ ignored: events.length, verified: 0, failed: 0 })
      expect(p.calls).toEqual([])
      expect(await transactionsOf(tx, w.org.id)).toEqual([])
      for (const id of ids) {
        const e = await eventOf(tx, id)
        expect(e).toMatchObject({ status: 'ignored', error: 'not_acted_on' })
        expect(e.processed_at).not.toBeNull()
      }
    }))

  it('ignores live money answering a test event, and writes nothing', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('1000.00', { domain: 'live' })
      const id = await w.store(v)
      await dueNow(tx, id, 1)
      const run = await processDueEvents(w.deps(w.answer(v)), {
        scope: { organizationId: w.org.id },
      })
      expect(run.ignored).toBe(1)
      expect(await eventOf(tx, id)).toMatchObject({ error: 'mode_differs' })
      expect(await transactionsOf(tx, w.org.id)).toEqual([])
    }))

  it('carries on past an event that throws', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const bad = w.transfer('1000.00')
      const good = w.transfer('2000.00')
      const badId = await w.store(bad)
      const goodId = await w.store(good)
      await dueNow(tx, badId, 1)
      await dueNow(tx, goodId, 1)
      await receivedAt(tx, badId, 120)
      const answers = w.answerBy(good)
      const transport = {
        ...answers,
        bind: (key: string) => {
          const g = answers.bind(key, { organizationId: w.org.id })
          return {
            ...g,
            verifyTransaction: (reference: string) =>
              reference === bad.reference
                ? Promise.reject(new Error('boom'))
                : g.verifyTransaction(reference),
          }
        },
      }
      const run = await processDueEvents(w.deps(transport), {
        scope: { organizationId: w.org.id },
      })
      expect(run).toMatchObject({ failed: 1, verified: 1 })
      expect(await eventOf(tx, badId)).toMatchObject({ status: 'failed', error: 'error' })
      expect(await eventOf(tx, goodId)).toMatchObject({ status: 'verified' })
    }))

  it('backs off 1, 2, 4 … 32, then 60 minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(backoffMinutes)).toEqual([1, 2, 4, 8, 16, 32, 60, 60])
  })

  it('stores those same steps on the event as Paystack stays down', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const id = await w.store(w.transfer('1000.00'))
      const p = scriptedGateway()
      const waits: number[] = []
      for (let i = 0; i < MAX_TRIES - 1; i++) {
        p.push('verifyTransaction', paystackFailure('limited', 429))
        await processEvent(w.deps(p), w.org.id, id)
        const r = await tx.execute<{ m: number }>(sql`select
          round(extract(epoch from (next_attempt_at - now())) / 60)::int as m
          from provider_events where id = ${id}`)
        waits.push(r.rows[0]?.m ?? -1)
        await dueNow(tx, id, 0)
      }
      expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60])
    }))

  it('gives up, with no call, on an event whose eighth try crashed', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const id = await w.store(w.transfer('1000.00'))
      await tx.execute(sql`update provider_events set attempts = ${MAX_TRIES},
        next_attempt_at = now() where id = ${id}`)
      const p = scriptedGateway()
      const run = await processDueEvents(w.deps(p), { scope: { organizationId: w.org.id } })
      expect(run.givenUp).toBe(1)
      expect(p.calls).toEqual([])
      expect(await eventOf(tx, id)).toMatchObject({ status: 'failed', next_attempt_at: null })
    }))
})

describe('finance paystack-sweep with stored payments', T, () => {
  it('receipts them, counts them, and prints no name, reference or amount', () =>
    withRollback(async (tx) => {
      const w = await moneyWorld(tx)
      const v = w.transfer('1000.00')
      const lost = w.transfer('2000.00', {
        to: { customerCode: 'CUS_nobody', accountNumber: '9900000000' },
      })
      const ids = [await w.store(v), await w.store(lost)]
      for (const id of ids) await dueNow(tx, id, 1)
      const io = memoryIo([])
      const code = await runCommand('finance', ['paystack-sweep'], {
        db: tx,
        io,
        operator: 'cron@api-1',
        mailer: w.mailer,
        storage: w.storage,
        paystack: w.answerBy(v, lost),
        now: () => new Date(),
        scheduled: true,
      })
      expect(code).toBe(0)
      const line = io.output.at(-1) ?? ''
      expect(line).toMatch(/receipted [1-9]\d*, to Unmatched money in [1-9]\d*/)
      expect(line).not.toMatch(/Adaeze|ADAEZE|1000\.00|2000\.00/)
      expect(line).not.toContain(v.reference)
      expect(await eventOf(tx, ids[0] ?? '')).toMatchObject({ status: 'verified' })
      expect(await eventOf(tx, ids[1] ?? '')).toMatchObject({ status: 'queued' })
      expect(await paystackReceipts(tx, w.org.id)).toHaveLength(1)
    }))
})
