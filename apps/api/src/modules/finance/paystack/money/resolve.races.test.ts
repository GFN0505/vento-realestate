import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { nextEntityNumber } from '@/lib/counters'
import { companyLockKey } from '@/modules/ledger/books'
import type { TestUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { resolveWorld } from './resolve.test-world'

// Match and issue receipt on committed data, on real connections (Finance slice 13 plan §9
// "Races", §12 "Lock order"): two people matching one row, and the match against a holder that
// takes the locks in Record receipt's order (company shared → project → buyer → sale → books
// settings). A wrong order would deadlock (40P01) every time.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const T = { timeout: 120_000 }

const committed = () =>
  db.transaction(async (tx) => {
    const w = await resolveWorld(tx)
    const q = await w.queueUnknown('2479167.00')
    return { w, q }
  })

const paystackOf = (orgId: string, user: TestUser) =>
  clientAs(db, user, { activeOrganizationId: orgId }).client.paystack

async function matchOn(orgId: string, user: TestUser, id: string, subscriptionId: string) {
  const c = paystackOf(orgId, user)
  const p = await c.matchPreview({ id, subscriptionId })
  return c.resolveUnmatched({ id, subscriptionId, expectedAllocation: p.digest })
}

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { data?: { reason?: string }; code?: string }).data?.reason ?? (r.reason as { code?: string }).code}`

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

async function waitUntilBlockedBy(holderPid: number) {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.execute<{ waiting: boolean }>(sql`
      select exists (select 1 from pg_stat_activity
        where wait_event_type = 'Lock' and ${holderPid}::int = any(pg_blocking_pids(pid))
      ) as waiting`)
    if (rows[0]?.waiting) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('the match never waited on the held lock')
}

function holder(first: (tx: Tx) => Promise<unknown>, then: (tx: Tx) => Promise<unknown>) {
  const locked = gate()
  const release = gate()
  let pid = 0
  const done = db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
    pid = rows[0]?.pid ?? 0
    await first(tx)
    locked.open()
    await release.opened
    await then(tx)
  })
  return { done, locked: locked.opened, release: release.open, pid: () => pid }
}

const receiptsOn = async (unmatchedId: string) =>
  (await db.execute(sql`select 1 from receipts where unmatched_money_id = ${unmatchedId}`)).rows
    .length

describe('two people matching one row', T, () => {
  it('give one receipt: the other is told it was matched', async () => {
    const { w, q } = await committed()
    const results = await Promise.allSettled([
      matchOn(w.org.id, w.tunde.user, q.id, w.adaezeSale),
      matchOn(w.org.id, w.aisha.user, q.id, w.chidiSale),
    ])
    expect(results.map(outcome).sort()).toEqual(['ok', 'unmatched_not_open'])
    expect(await receiptsOn(q.id)).toBe(1)
    const r = await db.execute<{ s: string }>(sql`select coalesce(sum(l.debit - l.credit), 0)::text
        as s from journal_lines l join ledger_accounts a on a.organization_id = l.organization_id
        and a.id = l.account_id where l.organization_id = ${w.org.id} and a.code = '2290'`)
    expect(r.rows[0]?.s).toBe('0.00')
  })

  it('a match and Leave for later at once: both land in some order, the row ends matched', async () => {
    const { w, q } = await committed()
    const results = await Promise.allSettled([
      matchOn(w.org.id, w.tunde.user, q.id, w.adaezeSale),
      paystackOf(w.org.id, w.aisha.user).leaveUnmatched({ id: q.id, note: 'Asked the bank' }),
    ])
    const out = results.map(outcome)
    expect(out[0]).toBe('ok')
    expect(['ok', 'unmatched_not_open']).toContain(out[1])
    const s = await db.execute<{ status: string }>(sql`select status::text as status
      from unmatched_money where id = ${q.id}`)
    expect(s.rows[0]?.status).toBe('resolved')
  })
})

describe('the match lock order', T, () => {
  it('Record receipt on the same sale holding it: the match waits, both land, no deadlock', async () => {
    const { w, q } = await committed()
    const preview = await paystackOf(w.org.id, w.tunde.user).matchPreview({
      id: q.id,
      subscriptionId: w.adaezeSale,
    })
    const h = holder(
      async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock_shared(${companyLockKey(w.org.id, w.victoria.id)})`,
        )
        await tx.execute(sql`select 1 from subscriptions where id = ${w.adaezeSale} for update`)
      },
      (tx) =>
        tx.execute(sql`select 1 from books_settings
          where organization_id = ${w.org.id} and entity_id = ${w.victoria.id} for share`),
    )
    await h.locked
    const matching = paystackOf(w.org.id, w.tunde.user).resolveUnmatched({
      id: q.id,
      subscriptionId: w.adaezeSale,
      expectedAllocation: preview.digest,
    })
    await waitUntilBlockedBy(h.pid())
    h.release()
    expect((await Promise.allSettled([h.done, matching])).map(outcome)).toEqual(['ok', 'ok'])
    expect(await receiptsOn(q.id)).toBe(1)
  })

  it('the row held first (as Leave for later): the match waits on it, no deadlock', async () => {
    const { w, q } = await committed()
    const preview = await paystackOf(w.org.id, w.tunde.user).matchPreview({
      id: q.id,
      subscriptionId: w.adaezeSale,
    })
    const h = holder(
      (tx) => tx.execute(sql`select 1 from unmatched_money where id = ${q.id} for update`),
      async () => {},
    )
    await h.locked
    const matching = paystackOf(w.org.id, w.tunde.user).resolveUnmatched({
      id: q.id,
      subscriptionId: w.adaezeSale,
      expectedAllocation: preview.digest,
    })
    await waitUntilBlockedBy(h.pid())
    h.release()
    expect((await Promise.allSettled([h.done, matching])).map(outcome)).toEqual(['ok', 'ok'])
  })
})

describe('a reversal against a settlement being stored', T, () => {
  it('both land: the reversal waits on the payment storeSettlement holds, no deadlock', async () => {
    const { w, paid } = await db.transaction(async (tx) => {
      const w = await resolveWorld(tx)
      return { w, paid: await w.receipted('1000000.00') }
    })
    const [receiptId] = paid.receiptIds
    if (!receiptId) throw new Error('no receipt')
    const asked = await clientAs(db, w.tunde.user, {
      activeOrganizationId: w.org.id,
    }).client.finance.receipts.reverse({
      id: receiptId,
      reason: 'wrong_subscription',
      note: 'Paid for the wrong buyer',
    })
    if (asked.status !== 'pending') throw new Error('expected pending')
    // As storeSettlement: the company's posting lock (shared), its payments FOR UPDATE, then the
    // posting's journal counter.
    const h = holder(
      async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock_shared(${companyLockKey(w.org.id, w.victoria.id)})`,
        )
        await tx.execute(sql`select 1 from paystack_transactions
          where id = ${paid.transactionId} for update`)
      },
      (tx) => nextEntityNumber(tx, w.org.id, w.victoria.id, 'journal_entry'),
    )
    await h.locked
    const approving = clientAs(db, w.aisha.user, {
      activeOrganizationId: w.org.id,
    }).client.approvals.decide({ requestId: asked.requestId, decision: 'approve' })
    await waitUntilBlockedBy(h.pid())
    h.release()
    expect((await Promise.allSettled([h.done, approving])).map(outcome)).toEqual(['ok', 'ok'])
    const rows = await db.execute(sql`select 1 from unmatched_money
      where organization_id = ${w.org.id} and reversed_receipt_id = ${receiptId}`)
    expect(rows.rows).toHaveLength(1)
  })
})
