import { addDays, lagosTodayIso } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { receipts, subscriptions, units } from '@/db/schema'
import { lapse } from '@/modules/sales/settle'
import { SYSTEM_ACTOR } from '@/modules/sales/subscription-access'
import { saleInput } from '@/modules/sales/subscriptions.test-world'
import { clientAs } from '@/test/router-client'
import { receiptsWorld } from './receipts.test-world'
import { expectedAllocation } from './receipts-read'

// The lock order, proved step by step on real connections (decision 0042, amended): another
// transaction holds a lock, `record` is started and seen WAITING on it in pg_stat_activity, then
// the holder takes its next lock and commits. A wrong order would deadlock here (40P01) every
// time, not just when the timing happens to line up.

const TODAY = lagosTodayIso()

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

/** Waits until some backend is blocked on a lock `holderPid` holds (10 s at most). */
async function waitUntilBlockedBy(holderPid: number) {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.execute<{ waiting: boolean }>(sql`
      select exists (
        select 1 from pg_stat_activity
        where wait_event_type = 'Lock' and ${holderPid}::int = any(pg_blocking_pids(pid))
      ) as waiting`)
    if (rows[0]?.waiting) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('record never waited on the held lock')
}

const failure = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

async function world() {
  const w = await db.transaction((tx) => receiptsWorld(tx))
  const client = (user: typeof w.tunde.user) =>
    clientAs(db, user, { activeOrganizationId: w.org.id, storage: w.storage })
  const [u] = await db
    .select({ id: units.id })
    .from(units)
    .where(and(eq(units.organizationId, w.org.id), eq(units.number, 'A-02')))
  const made = await client(w.grace.user).client.sales.subscriptions.create(
    saleInput({
      unitId: u?.id ?? '',
      contactId: w.adaeze.id,
      priceListId: w.list.id,
      listPrice: '85000000.00',
      plan: w.plan24,
      emailLetter: false,
    }),
  )
  if (made.status !== 'created') throw new Error('expected created')
  const sub = made.subscription.id
  const input = async () => ({
    subscriptionId: sub,
    amount: '1000000.00',
    currency: 'NGN' as const,
    receivedOn: TODAY,
    method: 'bank_transfer' as const,
    collectionAccountId: w.wema,
    bankReference: 'FT-LOCK',
    note: null,
    fx: null,
    expectedAllocation: await expectedAllocation(db, w.org.id, sub, '1000000.00', TODAY),
    duplicateOf: null,
    emailReceipt: false,
  })
  return { ...w, client, sub, input }
}

/** A transaction on its own connection: takes `first`, waits for the gate, then runs `then`. */
function holder(
  first: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<unknown>,
  then: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<unknown>,
) {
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

describe('the receipt lock order', { timeout: 60_000 }, () => {
  it('KYC verify holding the buyer then taking the subscription: the receipt waits on the buyer first, no deadlock', async () => {
    const w = await world()
    const h = holder(
      // As KYC verify: the buyer FOR UPDATE first …
      (tx) =>
        tx.execute(sql`select 1 from buyer_profiles
          where organization_id = ${w.org.id} and contact_id = ${w.adaeze.id} for update`),
      // … then the subscription, to activate it.
      (tx) => tx.execute(sql`select 1 from subscriptions where id = ${w.sub} for update`),
    )
    await h.locked
    const recording = w.client(w.tunde.user).client.finance.receipts.record(await w.input())
    await waitUntilBlockedBy(h.pid())
    h.release()
    const results = await Promise.allSettled([h.done, recording])
    expect(results.map(failure)).toEqual(['ok', 'ok'])
    expect(await db.select().from(receipts).where(eq(receipts.subscriptionId, w.sub))).toHaveLength(
      1,
    )
  })

  it('the sweep holding the subscription and lapsing it: the receipt waits on the subscription and is refused, no deadlock', async () => {
    const w = await world()
    // The offer ended yesterday (test-only shortcut past the flow guards).
    await db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(subscriptions)
        .set({
          subscribedOn: addDays(TODAY, -10),
          offerFirstUntil: addDays(TODAY, -5),
          offerValidUntil: addDays(TODAY, -1),
        })
        .where(eq(subscriptions.id, w.sub))
    })
    const ready = await w.input()
    const h = holder(
      (tx) => tx.execute(sql`select 1 from subscriptions where id = ${w.sub} for update`),
      async (tx) => {
        const [offer] = await tx.select().from(subscriptions).where(eq(subscriptions.id, w.sub))
        if (!offer) throw new Error('no offer')
        await lapse(tx, { organizationId: w.org.id, actor: SYSTEM_ACTOR }, offer)
      },
    )
    await h.locked
    const recording = w.client(w.tunde.user).client.finance.receipts.record(ready)
    await waitUntilBlockedBy(h.pid())
    h.release()
    const results = await Promise.allSettled([h.done, recording])
    expect(results.map(failure)).toEqual(['ok', 'CONFLICT:subscription_closed'])
    expect(await db.select().from(receipts).where(eq(receipts.subscriptionId, w.sub))).toEqual([])
  })
})
