import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { companyLockKey } from '@/modules/ledger/books'
import { expectedAllocation } from '@/modules/payments/receipts-read'
import { TODAY } from '@/modules/sales/sales.test-world'
import { clientAs } from '@/test/router-client'
import { moneyWorld, paystackReceipts } from './money.test-world'
import { settleReference } from './settle'

// Paystack's settle against the other money writers, on real connections (Finance slice 12 plan
// §12 "Lock order", modelled on receipts.lock-order.test.ts): another transaction holds a lock
// in its own order, the settle is started and seen WAITING on it, then the holder takes its next
// lock and commits. A wrong order would deadlock (40P01) every time. Order: reference → company
// (shared) → projects → buyer → sales → event → books settings → chart.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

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
  throw new Error('the settle never waited on the held lock')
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

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled' ? 'ok' : `${(r.reason as { code?: string }).code ?? 'error'}`

const world = () => db.transaction((tx) => moneyWorld(tx))

describe('the settle lock order', { timeout: 120_000 }, () => {
  it('KYC verify holding the buyer then the sale: the settle waits on the buyer, no deadlock', async () => {
    const w = await world()
    const v = w.transfer('1000.00')
    const h = holder(
      (tx) =>
        tx.execute(sql`select 1 from buyer_profiles
          where organization_id = ${w.org.id} and contact_id = ${w.adaeze.id} for update`),
      (tx) => tx.execute(sql`select 1 from subscriptions where id = ${w.adaezeSale} for update`),
    )
    await h.locked
    const settling = settleReference(w.deps(w.answer(v), { db }), {
      ...w.lineage,
      reference: v.reference,
    })
    await waitUntilBlockedBy(h.pid())
    h.release()
    const results = await Promise.allSettled([h.done, settling])
    expect(results.map(outcome)).toEqual(['ok', 'ok'])
    expect(await paystackReceipts(db, w.org.id)).toHaveLength(1)
  })

  it('a manual Record receipt on the same sale: both land, no deadlock', async () => {
    const w = await world()
    const v = w.transfer('1000.00')
    const h = holder(
      // As Record receipt: the company's posting lock (shared), the project, the buyer, the sale.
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
    const settling = settleReference(w.deps(w.answer(v), { db }), {
      ...w.lineage,
      reference: v.reference,
    })
    await waitUntilBlockedBy(h.pid())
    h.release()
    expect((await Promise.allSettled([h.done, settling])).map(outcome)).toEqual(['ok', 'ok'])
    // And a real Record receipt straight after, reading the settle's committed money.
    const client = clientAs(db, w.tunde.user, {
      activeOrganizationId: w.org.id,
      storage: w.storage,
    })
    await client.client.finance.receipts.record({
      subscriptionId: w.adaezeSale,
      amount: '2000.00',
      currency: 'NGN',
      receivedOn: TODAY,
      method: 'bank_transfer',
      collectionAccountId: w.wema,
      bankReference: null,
      note: null,
      fx: null,
      expectedAllocation: await expectedAllocation(db, w.org.id, w.adaezeSale, '2000.00', TODAY),
      duplicateOf: null,
      emailReceipt: false,
      requestKey: null,
    })
    const received = await db.execute<{ n: number }>(sql`select count(*)::int as n from receipts
      where subscription_id = ${w.adaezeSale}`)
    expect(received.rows[0]?.n).toBe(2)
  })

  it('the catch-up’s exclusive company lock: the settle waits, then posts', async () => {
    const w = await world()
    const v = w.transfer('1000.00')
    const h = holder(
      (tx) =>
        tx.execute(sql`select pg_advisory_xact_lock(${companyLockKey(w.org.id, w.victoria.id)})`),
      (tx) => tx.execute(sql`select 1 from ledger_charts where organization_id = ${w.org.id}`),
    )
    await h.locked
    const settling = settleReference(w.deps(w.answer(v), { db }), {
      ...w.lineage,
      reference: v.reference,
    })
    await waitUntilBlockedBy(h.pid())
    h.release()
    expect((await Promise.allSettled([h.done, settling])).map(outcome)).toEqual(['ok', 'ok'])
    const posted = await db.execute(sql`select 1 from journal_entries
      where organization_id = ${w.org.id} and source_type = 'receipt'`)
    expect(posted.rows).toHaveLength(1)
  })

  it('an ending holding the project then the sale: the settle waits on the project', async () => {
    const w = await world()
    const v = w.transfer('1000.00')
    const h = holder(
      (tx) => tx.execute(sql`select 1 from projects where id = ${w.vg.id} for update`),
      (tx) => tx.execute(sql`select 1 from subscriptions where id = ${w.adaezeSale} for update`),
    )
    await h.locked
    const settling = settleReference(w.deps(w.answer(v), { db }), {
      ...w.lineage,
      reference: v.reference,
    })
    await waitUntilBlockedBy(h.pid())
    h.release()
    expect((await Promise.allSettled([h.done, settling])).map(outcome)).toEqual(['ok', 'ok'])
  })
})
