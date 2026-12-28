import { postRevaluationInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { contextFor } from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { gate, pidOf, sleep } from '../catch-up/catch-up.committed.test-world'
import { cr, dr, writeEntry } from '../ledger.test-world'
import { postRevaluation } from './post-run'
import { previewRevaluation } from './preview'
import { ON, revaluationWorld } from './revaluation.test-world'

// Revaluation on real connections (Finance slice 7 plan §9 "Races"; decisions 0075, 0078): the run
// holds the company's books row for update, and the rates it uses for share, from reading the
// balances to posting. A posting in flight, a second run, a lock and a rate correction each either
// finish before the run reads, so the run sees them and refuses its stale preview, or wait for it.
// Each test commits its own organization.

const T = { timeout: 120_000 }
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const reason = (e: unknown) => (e as { data?: { reason?: string } }).data?.reason ?? String(e)

async function blockedBy(holderPid: number): Promise<number> {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.execute<{ pid: number }>(sql`
      select pid from pg_stat_activity
      where wait_event_type = 'Lock' and ${holderPid}::int = any(pg_blocking_pids(pid))
      limit 1`)
    if (rows[0]) return rows[0].pid
    await sleep(20)
  }
  throw new Error('nothing ever waited on the lock holder')
}

async function holding(take: (tx: Tx) => unknown) {
  const held = gate()
  const release = gate()
  let pid = 0
  const done = db.transaction(async (tx) => {
    pid = await pidOf(tx)
    await take(tx)
    held.open()
    await release.opened
  })
  await held.opened
  return { pid, release: release.open, done }
}

/** Committed: £12,600 received at ₦1,960 and the GBP rate at the month-end, ₦1,975. */
async function committed() {
  const w = await db.transaction(async (tx) => {
    const world = await revaluationWorld(tx)
    const sale = await world.offer('A-03', world.chidi.id, { fx: { rate: '1960' } })
    await world.record(world.tunde.user, sale, '12600.00', world.gbp('1960'))
    const rateId = await world.rate('1975')
    return { ...world, rateId, suspense: await world.accountId('2290') }
  })
  const ctx = await contextFor(db, w.tunde.user, w.org)
  const input = { entityId: w.victoria.id, on: ON, rates: [] }
  const preview = () => previewRevaluation(ctx, input, ON)
  const post = (digest: string) =>
    postRevaluation(ctx, postRevaluationInput.parse({ ...input, digest }), ON)
  const runs = async () => {
    const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n
      from fx_revaluations where organization_id = ${w.org.id}`)
    return rows[0]?.n ?? -1
  }
  return { w, preview, post, runs }
}

describe('revaluation races', T, () => {
  it('a posting in flight: the run waits for it, sees it and refuses the stale preview', async () => {
    const s = await committed()
    const seen = await s.preview()
    const { suspense } = s.w
    const inFlight = await holding(async (tx) => {
      // What every posting does first (post.ts): the books row for share.
      await tx.execute(sql`select 1 from books_settings
        where organization_id = ${s.w.org.id} and entity_id = ${s.w.victoria.id} for share`)
      await writeEntry(tx, s.w.org, {
        entityId: s.w.victoria.id,
        lines: [
          dr(s.w.gbpAccount, '196000.00', {
            currency: 'GBP',
            currencyAmount: '100.00',
            fxRate: '1960',
            fxRateSource: 'cbn_official',
            fxRateDate: ON,
            collectionAccountId: s.w.vgGbp,
          }),
          cr(suspense, '196000.00'),
        ],
      })
    })
    const run = s.post(seen.digest).catch(reason)
    await blockedBy(inFlight.pid)
    inFlight.release()
    await inFlight.done
    expect(await run).toBe('revaluation_changed')
    const again = await s.preview()
    expect(again.units[0]).toMatchObject({ balance: '12700.00', difference: '190500.00' })
    await expect(s.post(again.digest)).resolves.toMatchObject({ run: { changed: 1 } })
  })

  it('two runs at once: one posts, the other sees nothing left and refuses', async () => {
    const s = await committed()
    const seen = await s.preview()
    const outcomes = await Promise.allSettled([s.post(seen.digest), s.post(seen.digest)])
    const posted = outcomes.filter((o) => o.status === 'fulfilled')
    const refusedWith = outcomes.flatMap((o) => (o.status === 'rejected' ? [reason(o.reason)] : []))
    expect(posted).toHaveLength(1)
    expect(refusedWith).toEqual(['nothing_to_revalue'])
    expect(await s.runs()).toBe(1)
  })

  it('a lock that lands first: the run waits, then refuses the locked month', async () => {
    const s = await committed()
    const seen = await s.preview()
    const locking = await holding((tx) => setLockForTest(tx, s.w.org, s.w.victoria.id, ON))
    const run = s.post(seen.digest).catch(reason)
    await blockedBy(locking.pid)
    locking.release()
    await locking.done
    expect(await run).toBe('books_locked')
    expect(await s.runs()).toBe(0)
  })

  it('a rate correction in flight: the run waits for it, then refuses the stale preview', async () => {
    const s = await committed()
    const seen = await s.preview()
    const correcting = await holding((tx) =>
      tx.execute(sql`update fx_rates set rate = 1980, version = 2 where id = ${s.w.rateId}`),
    )
    const run = s.post(seen.digest).catch(reason)
    await blockedBy(correcting.pid)
    correcting.release()
    await correcting.done
    expect(await run).toBe('revaluation_changed')
    const again = await s.preview()
    expect(again.units[0]).toMatchObject({ newNgn: '24948000.00', difference: '252000.00' })
    await expect(s.post(again.digest)).resolves.toMatchObject({ run: { changed: 1 } })
  })

  it('a correction after the run has the rate: refused as used', async () => {
    const s = await committed()
    const seen = await s.preview()
    await s.post(seen.digest)
    const e = await db
      .execute(sql`update fx_rates set rate = 1980, version = 2 where id = ${s.w.rateId}`)
      .then(
        () => 'updated',
        () => 'refused',
      )
    expect(e).toBe('refused')
  })
})

/** Committed: a GBP refund due on Adaeze's Victoria Gardens sale (a 2220 unit) and the GBP rate. */
async function committedRefund() {
  const w = await db.transaction(async (tx) => {
    const world = await revaluationWorld(tx)
    const sale = await world.paidSale('A-02', { fx: '1960', amount: '1000.00' })
    const none = { percent: '0.00', clause: null }
    await world.setTerms(none, none)
    await world.endWithRefund(sale, 'cancelled')
    await world.rate('1975')
    return {
      ...world,
      sale,
      suspense: await world.accountId('2290'),
      other: await world.accountId('1240'),
    }
  })
  const ctx = await contextFor(db, w.tunde.user, w.org)
  const input = { entityId: w.victoria.id, on: ON, rates: [] }
  return {
    w,
    preview: () => previewRevaluation(ctx, input, ON),
    post: (digest: string) =>
      postRevaluation(ctx, postRevaluationInput.parse({ ...input, digest }), ON),
  }
}

/**
 * A writer in holdBooks' order on its own connection: `first` (a project or sale FOR UPDATE, as
 * a goods receipt, an ending or a receipt takes it), then, once released, the books row FOR SHARE
 * and an entry, as post() does.
 */
async function writerHolding(
  s: Awaited<ReturnType<typeof committedRefund>>,
  first: (tx: Tx) => unknown,
) {
  const held = gate()
  const go = gate()
  let pid = 0
  const done = db.transaction(async (tx) => {
    pid = await pidOf(tx)
    await first(tx)
    held.open()
    await go.opened
    await tx.execute(sql`set local lock_timeout = '5s'`)
    await tx.execute(sql`select 1 from books_settings
      where organization_id = ${s.w.org.id} and entity_id = ${s.w.victoria.id} for share`)
    await writeEntry(tx, s.w.org, {
      entityId: s.w.victoria.id,
      lines: [dr(s.w.other, '1000.00'), cr(s.w.suspense, '1000.00')],
    })
  })
  await held.opened
  return { pid: () => pid, go: go.open, done }
}

describe('a run beside project and sale writers', T, () => {
  it('a goods receipt holding the 2220 unit’s project: the run waits before the books, no deadlock', async () => {
    const s = await committedRefund()
    const seen = await s.preview()
    expect(seen.units.some((u) => u.accountId === s.w.payable)).toBe(true)
    const writer = await writerHolding(s, (tx) =>
      tx.execute(sql`select 1 from projects
        where organization_id = ${s.w.org.id} and id = ${s.w.vg.id} for update`),
    )
    const run = s.post(seen.digest)
    await blockedBy(writer.pid())
    writer.go()
    await expect(writer.done).resolves.toBeUndefined()
    await expect(run).resolves.toMatchObject({ run: { changed: expect.any(Number) } })
  })

  it('a money path holding the sale: the run waits before the books, no deadlock', async () => {
    const s = await committedRefund()
    const seen = await s.preview()
    const writer = await writerHolding(s, (tx) =>
      tx.execute(sql`select 1 from subscriptions
        where organization_id = ${s.w.org.id} and id = ${s.w.sale} for update`),
    )
    const run = s.post(seen.digest)
    await blockedBy(writer.pid())
    writer.go()
    await expect(writer.done).resolves.toBeUndefined()
    await expect(run).resolves.toMatchObject({ run: { changed: expect.any(Number) } })
  })
})
