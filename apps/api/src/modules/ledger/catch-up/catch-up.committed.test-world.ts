import { Decimal } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { type DbOrTx, db } from '@/db/client'
import { expectedAllocation } from '@/modules/payments/receipts-read'
import { TODAY } from '@/modules/sales/sales.test-world'
import { createUnits } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { ledgerOf, START } from '../posting.test-world'
import { AFTER, type CatchUpWorld, catchUpWorld } from './catch-up.test-world'
import { runCatchUp } from './run'

// Committed worlds for the catch-up's races on real connections (Finance slice 3 plan §9 "Races"):
// one sale per unit with a receipt dated after the start, the books then started. Each call
// commits its own organization, so nothing is shared between tests.

export function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function pidOf(tx: DbOrTx) {
  return (await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)).rows[0]?.pid ?? 0
}

export const unitNames = (n: number) =>
  Array.from({ length: n }, (_, i) => `Q-${String(i + 1).padStart(4, '0')}`)

/** A committed world: one sale per new unit, each with a receipt after the start. */
export async function committedWorld(units: readonly string[], o: { receipts?: number } = {}) {
  const made = await db.transaction(async (tx) => {
    const w = await catchUpWorld(tx)
    await createUnits(tx, w.org, w.vg, { type: w.t3, numbers: [...units], areaId: w.blocks.a.id })
    const sales: string[] = []
    const receiptIds: string[] = []
    for (const [i, unit] of units.entries()) {
      const sub = await w.offerOn(unit, i % 2 ? w.chidi.id : w.adaeze.id, START)
      for (let k = 0; k < (o.receipts ?? 1); k++) {
        const r = await w.record(w.tunde.user, sub, '1000000.00', {
          receivedOn: AFTER(1 + ((i + k) % 5)),
          reference: `R-${i}-${k}`,
          email: false,
        })
        receiptIds.push(r.receipt.id)
      }
      sales.push(sub)
    }
    await w.start()
    return { w, sales, receiptIds }
  })
  return made as { w: CatchUpWorld; sales: string[]; receiptIds: string[] }
}

/** A receipt recorded live through the real service, on a committed connection. */
export async function liveReceipt(w: CatchUpWorld, subscriptionId: string, reference: string) {
  const amount = '250000.00'
  return clientAs(db, w.tunde.user).client.finance.receipts.record({
    subscriptionId,
    amount,
    currency: 'NGN',
    receivedOn: TODAY,
    method: 'bank_transfer',
    collectionAccountId: w.wema,
    bankReference: reference,
    note: null,
    fx: null,
    expectedAllocation: await expectedAllocation(db, w.org.id, subscriptionId, amount, TODAY),
    duplicateOf: null,
    emailReceipt: false,
    requestKey: null,
  })
}

/** Reverses a receipt live: Tunde asks, Aisha approves, on committed connections. */
export async function liveReverse(w: CatchUpWorld, receiptId: string) {
  const out = await clientAs(db, w.tunde.user).client.finance.receipts.reverse({
    id: receiptId,
    reason: 'wrong_subscription',
    note: 'Wrong buyer',
  })
  if (out.status !== 'pending') throw new Error('expected pending')
  await clientAs(db, w.aisha.user).client.approvals.decide({
    requestId: out.requestId,
    decision: 'approve',
  })
}

/** The company's entries: numbers in order, posting keys, and whether each balances. */
export async function ledgerSummary(w: CatchUpWorld) {
  const entries = await ledgerOf(db, w.org.id, w.victoria.id)
  return {
    entries,
    numbers: entries.map((e) => e.number),
    keys: entries.map((e) => `${e.rows[0]?.source_id}:${e.key}`),
    unbalanced: entries.filter(
      (e) => !e.rows.reduce((t, l) => t.plus(l.debit).minus(l.credit), new Decimal(0)).isZero(),
    ).length,
  }
}

/**
 * Runs the company's catch-up until it isn't `busy`: a cron run in another test file (they share
 * the test database and run every unfinished company) may hold the runner lock for a batch.
 */
export async function runToFinish(w: CatchUpWorld) {
  for (let i = 0; i < 200; i++) {
    const out = await runCatchUp(db, w.org.id, w.victoria.id)
    if (out.outcome !== 'busy') return out.outcome
    await sleep(50)
  }
  return 'busy'
}

export const consecutive = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

/** Everything that went wrong in a Promise.allSettled, as the database's own words. */
export function failures(results: PromiseSettledResult<unknown>[]) {
  return results.flatMap((r) =>
    r.status === 'rejected'
      ? [String((r.reason as { cause?: { message?: string } }).cause?.message ?? r.reason)]
      : [],
  )
}
