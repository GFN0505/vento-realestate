import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { units } from '@/db/schema'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { clientAs } from '@/test/router-client'
import { saleInput } from '../subscriptions.test-world'

// Log call's lock order, proved on real connections (decision 0042, amended): KYC verify holds the
// buyer's contact FOR UPDATE, then locks the subscription to activate it. Log call takes KEY
// SHARE on the contact (its foreign key needs it) before the subscription, so it waits on the
// buyer and both finish; the other order deadlocks (40P01) every time.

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
  throw new Error('log call never waited on the held lock')
}

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

describe('the call lock order', { timeout: 60_000 }, () => {
  it('KYC verify holding the buyer then taking the subscription: the call waits on the buyer, no deadlock', async () => {
    const w = await db.transaction((tx) => receiptsWorld(tx))
    const { client } = clientAs(db, w.grace.user, {
      activeOrganizationId: w.org.id,
      storage: w.storage,
    })
    const [unit] = await db
      .select({ id: units.id })
      .from(units)
      .where(and(eq(units.organizationId, w.org.id), eq(units.number, 'A-02')))
    const made = await client.sales.subscriptions.create(
      saleInput({
        unitId: unit?.id ?? '',
        contactId: w.adaeze.id,
        priceListId: w.list.id,
        listPrice: '85000000.00',
        plan: w.plan24,
        emailLetter: false,
      }),
    )
    if (made.status !== 'created') throw new Error('expected created')
    const sub = made.subscription.id
    const locked = gate()
    const release = gate()
    let pid = 0
    const holder = db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
      pid = rows[0]?.pid ?? 0
      // As KYC verify: the buyer FOR UPDATE first …
      await tx.execute(sql`select 1 from contacts
        where organization_id = ${w.org.id} and id = ${w.adaeze.id} for update`)
      locked.open()
      await release.opened
      // … then the subscription, to activate it.
      await tx.execute(sql`select 1 from subscriptions where id = ${sub} for update`)
    })
    await locked.opened
    const logging = client.sales.calls.log({ subscriptionId: sub, outcome: 'reached' })
    await waitUntilBlockedBy(pid)
    release.open()
    const results = await Promise.allSettled([holder, logging])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
  })
})
