import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { refundsWorld } from '@/modules/payments/refunds/refunds.test-world'
import { TODAY as SALE_DAY } from '@/modules/sales/sales.test-world'
import { clientAs } from '@/test/router-client'
import { gate, pidOf, sleep } from '../catch-up/catch-up.committed.test-world'
import { addRateRow } from './fx.test-world'

// A rate change racing a refund payment that copies it, on real connections (Finance slice 7
// plan §5; decision 0077). The payment holds the listed rate it cites FOR SHARE, so it waits for
// a correction in flight (it touches no other lock the correction holds: without the hold it
// would never wait). The other way round, a correction waiting for a payment in flight, is the
// same lock pair as the receipt race in fx.races.test.ts. Commits its own organization.

const T = { timeout: 120_000 }

/** A backend waiting on a lock `holderPid` holds (10 s at most). */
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

/** Runs `take` in a transaction on its own connection and keeps it open until released. */
async function holding(take: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => unknown) {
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

/** A GBP sale ended with a refund due, and a bank rate of ₦2,090 listed for the day. */
async function committedRefund() {
  return db.transaction(async (tx) => {
    const w = await refundsWorld(tx)
    const sub = await w.paidSale('A-02', { fx: '2100' })
    const { refundId } = await w.endWithRefund(sub, 'cancelled')
    const rateId = await addRateRow(tx, w.org, { date: SALE_DAY, rate: '2090', source: 'bank' })
    return { w, refundId, rateId }
  })
}
type Refund = Awaited<ReturnType<typeof committedRefund>>

const payAt2090 = ({ w, refundId }: Refund) =>
  clientAs(db, w.tunde.user).client.finance.refunds.recordPayment(
    w.payInput(refundId, '100.00', {
      account: w.vgGbp,
      fx: { rate: '2090', source: 'bank', date: SALE_DAY },
    }),
  )

describe('a correction and a refund payment using the rate, at once', T, () => {
  it('a payment waits for a correction in flight, then copies a value no longer listed', async () => {
    const s = await committedRefund()
    const correcting = await holding((tx) =>
      tx.execute(sql`update fx_rates set rate = 2095, version = 2 where id = ${s.rateId}`),
    )
    const payment = payAt2090(s)
    await blockedBy(correcting.pid)
    correcting.release()
    await correcting.done
    await expect(payment).resolves.toBeDefined()
    // The payment kept ₦2,090; the listed ₦2,095 is unused, so it can still be corrected.
    const rates = clientAs(db, s.w.tunde.user).client.accounting.fx.rates
    await expect(rates.correct({ id: s.rateId, version: 2, rate: '2096' })).resolves.toMatchObject({
      version: 3,
    })
  })
})
