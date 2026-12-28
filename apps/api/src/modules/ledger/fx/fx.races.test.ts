import { lagosTodayIso } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { auditEvents } from '@/db/schema'
import { nextNumber } from '@/lib/counters'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { TODAY as SALE_DAY } from '@/modules/sales/sales.test-world'
import { createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { gate, pidOf, sleep } from '../catch-up/catch-up.committed.test-world'
import { addRateRow, rateRow } from './fx.test-world'

// Rates on real connections (Finance slice 7 plan §5, §9 "Races"): two adds of one rate, and a
// correction racing a receipt that uses the rate, both ways round. Each test commits its own
// organization.

const T = { timeout: 120_000 }
const TODAY = lagosTodayIso()

const reason = (e: unknown) => (e as { data?: { reason?: string } }).data?.reason ?? String(e)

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

/** Holds whatever `take` locks until released. */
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

async function committedSale() {
  return db.transaction(async (tx) => {
    const w = await receiptsWorld(tx)
    const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
    const rateId = await addRateRow(tx, w.org, { date: SALE_DAY, rate: '2011' })
    return { w, sub, rateId }
  })
}

type Sale = Awaited<ReturnType<typeof committedSale>>

/** Tunde records £100 at ₦2,011, the listed CBN rate, through the router on its own connection. */
async function recordAt2011({ w, sub }: Sale) {
  const { expectedAllocation } = await import('@/modules/payments/receipts-read')
  return clientAs(db, w.tunde.user).client.finance.receipts.record({
    subscriptionId: sub,
    amount: '100.00',
    currency: 'GBP',
    receivedOn: SALE_DAY,
    method: 'foreign_transfer',
    collectionAccountId: w.vgGbp,
    bankReference: null,
    note: null,
    fx: { rate: '2011', source: 'cbn_official', date: SALE_DAY },
    expectedAllocation: await expectedAllocation(db, w.org.id, sub, '100.00', SALE_DAY),
    duplicateOf: null,
    emailReceipt: false,
    requestKey: null,
  })
}

describe('a correction and a receipt using the rate, at once', T, () => {
  it('the receipt in flight finishes first; the correction is then refused as used', async () => {
    const s = await committedSale()
    const rates = clientAs(db, s.w.tunde.user).client.accounting.fx.rates
    // The receipt takes its number after it has locked the rate: hold the counter to pause it.
    const counter = await holding((tx) => nextNumber(tx, s.w.org.id, 'receipt'))
    const receipt = recordAt2011(s)
    const receiptPid = await blockedBy(counter.pid)
    const correction = rates.correct({ id: s.rateId, version: 1, rate: '2012' }).catch(reason)
    await blockedBy(receiptPid)
    counter.release()
    await counter.done
    await expect(receipt).resolves.toMatchObject({ receipt: { id: expect.any(String) } })
    expect(await correction).toBe('rate_used')
    expect(await rateRow(db, s.w.org.id, s.rateId)).toMatchObject({
      rate: '2011.000000',
      version: 1,
    })
  })

  it('a receipt that starts while a correction lands waits, then compares with the new rate', async () => {
    const s = await committedSale()
    const correcting = await holding((tx) =>
      tx.execute(sql`update fx_rates set rate = 2000, version = 2 where id = ${s.rateId}`),
    )
    const receipt = recordAt2011(s)
    await blockedBy(correcting.pid)
    correcting.release()
    await correcting.done
    await receipt
    const [audit] = await db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, s.w.org.id),
          eq(auditEvents.action, 'finance.receipt.recorded'),
        ),
      )
    expect(audit?.metadata).toMatchObject({ cbnRate: '2000.000000', edited: true })
  })
})

describe('two writes at once', T, () => {
  async function committedOrg() {
    return db.transaction(async (tx) => {
      const org = await createOrganization(tx)
      const aisha = await createMember(tx, org, { role: 'finance' })
      return { org, rates: clientAs(db, aisha.user).client.accounting.fx.rates }
    })
  }
  const base = { currency: 'GBP' as const, date: TODAY, source: 'cbn_official' as const }
  const settled = async (calls: Promise<unknown>[]) =>
    (await Promise.allSettled(calls)).map((r) =>
      r.status === 'fulfilled' ? 'ok' : reason(r.reason),
    )

  it('two adds of the same day and source: one wins', async () => {
    const { org, rates } = await committedOrg()
    const out = await settled([
      rates.add({ ...base, rate: '1960' }),
      rates.add({ ...base, rate: '1961' }),
    ])
    expect(out.sort()).toEqual(['ok', 'rate_exists'])
    const { rows } = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from fx_rates where organization_id = ${org.id}`,
    )
    expect(rows[0]?.n).toBe(1)
  })

  it('two corrections from the same version: one wins, one is stale', async () => {
    const { rates } = await committedOrg()
    const row = await rates.add({ ...base, rate: '1960' })
    const out = await settled([
      rates.correct({ id: row.id, version: 1, rate: '1961' }),
      rates.correct({ id: row.id, version: 1, rate: '1962' }),
    ])
    expect(out.sort()).toEqual(['ok', 'stale'])
  })
})
