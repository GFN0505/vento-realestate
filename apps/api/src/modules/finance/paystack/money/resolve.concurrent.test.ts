import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import type { TestUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { resolveWorld } from './resolve.test-world'

// Committed data, real connections: a double submit, and what the person who loses a race is told
// (Finance slice 13 plan §4: "Aisha Bello matched this to SUB-0142 at 14:02.").

const T = { timeout: 120_000 }

const paystackOf = (orgId: string, user: TestUser) =>
  clientAs(db, user, { activeOrganizationId: orgId }).client.paystack

const committed = (naira: string, currency = 'NGN') =>
  db.transaction(async (tx) => {
    const w = await resolveWorld(tx)
    const q = await w.queueUnknown(naira, { currency })
    return { w, q }
  })

/** Until `n` backends queue behind the holder, directly or behind one another. */
async function waitingOn(holderPid: number, n: number) {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.execute<{ n: number }>(sql`with recursive behind(pid) as (
        select ${holderPid}::int
        union
        select a.pid from pg_stat_activity a, behind b
        where b.pid = any(pg_blocking_pids(a.pid)))
      select (count(*) - 1)::int as n from behind`)
    if ((rows[0]?.n ?? 0) >= n) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error(`fewer than ${n} waiting behind the held lock`)
}

/** Holds a transaction open after `work`, until released. */
async function hold(work: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => unknown) {
  let release = () => {}
  const released = new Promise<void>((r) => {
    release = r
  })
  let ready = (_: number) => {}
  const started = new Promise<number>((r) => {
    ready = r
  })
  const done = db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
    await work(tx)
    ready(rows[0]?.pid ?? 0)
    await released
  })
  return { done, pid: await started, release }
}

const messageOf = (r: PromiseSettledResult<unknown>) =>
  r.status === 'rejected' ? (r.reason as Error).message : null

describe('double submit and races', T, () => {
  // An idempotent retry (the same person, sale and allocation): both answer the one receipt.
  it('the same match sent twice at once makes one receipt, and both are told it', async () => {
    const { w, q } = await committed('1000000.00')
    const p = paystackOf(w.org.id, w.tunde.user)
    const { digest } = await p.matchPreview({ id: q.id, subscriptionId: w.adaezeSale })
    const input = { id: q.id, subscriptionId: w.adaezeSale, expectedAllocation: digest }
    const [a, b] = await Promise.all([p.resolveUnmatched(input), p.resolveUnmatched(input)])
    expect(a.receipt).toEqual(b.receipt)
    const n = await db.execute(sql`select 1 from receipts where unmatched_money_id = ${q.id}`)
    expect(n.rows).toHaveLength(1)
  })

  it('two people matching to two sales: the loser is told who matched it, and to which', async () => {
    const { w, q } = await committed('1000000.00')
    const calls = await Promise.all(
      (
        [
          [w.tunde.user, w.adaezeSale],
          [w.aisha.user, w.chidiSale],
        ] as const
      ).map(async ([user, subscriptionId]) => {
        const p = paystackOf(w.org.id, user)
        const { digest } = await p.matchPreview({ id: q.id, subscriptionId })
        return () => p.resolveUnmatched({ id: q.id, subscriptionId, expectedAllocation: digest })
      }),
    )
    // Both reach the row while it is held, so the second reads it as it changes under it.
    const h = await hold((tx) =>
      tx.execute(sql`select 1 from unmatched_money where id = ${q.id} for update`),
    )
    const racing = Promise.allSettled(calls.map((call) => call()))
    await waitingOn(h.pid, 2)
    h.release()
    await h.done
    const results = await racing
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(results.map(messageOf).find(Boolean)).toMatch(
      /^(Tunde Ola|Aisha Bello) matched this to SUB-\d+ at/,
    )
  })

  it('Leave for later that waited on a Close is told who closed it', async () => {
    const { w, q } = await committed('50.00', 'USD')
    const h = await hold((tx) =>
      tx.execute(sql`update unmatched_money set status = 'dismissed', closed_note = 'Refunded',
        closed_by_user_id = ${w.tunde.user.id}, closed_at = now() where id = ${q.id}`),
    )
    const leaving = Promise.allSettled([
      paystackOf(w.org.id, w.aisha.user).leaveUnmatched({ id: q.id, note: 'Asked the bank' }),
    ])
    await waitingOn(h.pid, 1)
    h.release()
    await h.done
    const [result] = await leaving
    expect(result && messageOf(result)).toMatch(/^Tunde Ola /)
  })

  it('two Closes at once: one closes it, one note is kept', async () => {
    const { w, q } = await committed('50.00', 'USD')
    const results = await Promise.allSettled([
      paystackOf(w.org.id, w.tunde.user).closeUnmatched({ id: q.id, note: 'Refunded by Tunde' }),
      paystackOf(w.org.id, w.aisha.user).closeUnmatched({ id: q.id, note: 'Refunded by Aisha' }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const audits = await db.execute(sql`select 1 from audit_events
      where organization_id = ${w.org.id} and action = 'finance.unmatched.dismissed'`)
    expect(audits.rows).toHaveLength(1)
  })
})
