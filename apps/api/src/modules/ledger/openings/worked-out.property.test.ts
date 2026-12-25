import { addDays, Decimal, daysBetween } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { receiptReversals, receipts } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { type PostingWorld, postingWorld } from '../posting.test-world'
import {
  backdate,
  builderLines,
  cover,
  sums,
  workedOutNow,
  writeWorkedOut,
} from './openings.test-world'

// Property test on real Postgres (Finance slice 3 plan §9 "Worked out"): seeded random worlds of
// NGN and GBP sales paid by several receipts (some cash, some at other rates), some reversed,
// some ended with a refund part paid back, every source moved to a random day in the two months
// before today, and a random start date among them. For each, the worked-out 2200, 2210 and 2220
// equal the sum of what the slice 2 builders post over the keys the approval covers, per sale,
// buyer, project, currency and rate, to the kobo; and covering twice writes nothing the second
// time. Each case runs in a savepoint that is rolled back. The default run keeps the suite quick;
// `WORKED_OUT_CASES=200` runs the plan's 200.

const CASES = Number(process.env.WORKED_OUT_CASES ?? 10)
const UNITS = ['A-02', 'A-03', 'C-01'] as const
const RATES = ['1950.000000', '1960.500000', '1975.250000'] as const

/** mulberry32: the same "random" cases every run. */
function seeded(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Rng = () => number
const int = (rng: Rng, min: number, max: number) => min + Math.floor(rng() * (max - min + 1))
const pick = <T>(rng: Rng, list: readonly T[]): T => list[int(rng, 0, list.length - 1)] as T

class Rolled extends Error {}

const BASE = addDays(TODAY, -60)

/** Days move forward from BASE, never past today. */
function clock(rng: Rng) {
  let day = BASE
  return () => {
    day = addDays(day, int(rng, 0, 4))
    if (day > TODAY) day = TODAY
    return day
  }
}

async function reverse(w: PostingWorld, receiptId: string) {
  const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
    id: receiptId,
    reason: 'wrong_subscription',
    note: 'Wrong buyer',
  })
  if (out.status !== 'pending') throw new Error('expected pending')
  await w.client(w.aisha.user).client.approvals.decide({
    requestId: out.requestId,
    decision: 'approve',
  })
}

async function liveReceipts(tx: DbOrTx, w: PostingWorld, sub: string) {
  const rows = await tx
    .select({ id: receipts.id, status: receipts.status })
    .from(receipts)
    .where(and(eq(receipts.organizationId, w.org.id), eq(receipts.subscriptionId, sub)))
  return rows.filter((r) => r.status !== 'reversed').map((r) => r.id)
}

async function oneSale(w: PostingWorld, rng: Rng, unit: string, next: () => string) {
  const { tx } = w
  const foreign = rng() < 0.4
  const saleRate = pick(rng, RATES)
  const sub = await w.offer(unit, foreign ? w.chidi.id : w.adaeze.id, {
    ...(unit === 'C-01' && { listPrice: '98000000.00' }),
    ...(foreign && { fx: { rate: saleRate } }),
  })
  const pay = (amount: string, n: number) =>
    w.record(
      w.tunde.user,
      sub,
      amount,
      foreign
        ? { ...w.gbp(pick(rng, RATES)), reference: `TRF-${unit}-${n}` }
        : { reference: `TRF-${unit}-${n}`, ...(rng() < 0.2 && { method: 'cash' as const }) },
    )
  const ids: string[] = []
  let held = false
  for (let n = 0; n < int(rng, 1, 3); n++) {
    const amount = foreign
      ? `${int(rng, 1000, 9000)}.${int(rng, 10, 99)}`
      : `${int(rng, 1, 9)}000000.00`
    const r = await pay(amount, n)
    held ||= r.held
    ids.push(r.receipt.id)
    await backdate(tx, 'receipts', { column: 'id', id: r.receipt.id }, next())
  }
  // Held cash posts like any receipt; it stays held here (no reversal or ending around it).
  if (held) return
  if (rng() < 0.3) {
    const id = pick(rng, ids)
    await reverse(w, id)
    await backdate(tx, 'receipt_reversals', { column: 'receipt_id', id }, next())
  }
  if (rng() < 0.4 && (await liveReceipts(tx, w, sub)).length > 0) {
    const { refundId, endingId } = await w.endWithRefund(sub, 'cancelled')
    await backdate(tx, 'subscription_endings', { column: 'id', id: endingId }, next())
    const due = (await w.refundRow(refundId)).due
    for (let n = 0; n < int(rng, 0, 2); n++) {
      const part = new Decimal(due).div(int(rng, 3, 6)).toFixed(2)
      const fx = { rate: pick(rng, RATES), source: 'cbn_official' as const, date: TODAY }
      const out = await w.pay(w.tunde.user, refundId, part, foreign ? { account: w.vgGbp, fx } : {})
      await backdate(tx, 'refund_payments', { column: 'id', id: out.payment.id }, next())
    }
  }
}

type Seen = { lines: number; sales: number; reversed: number }

async function runCase(w: PostingWorld, rng: Rng): Promise<Seen> {
  let seen: Seen = { lines: 0, sales: 0, reversed: 0 }
  await w.tx
    .transaction(async (tx) => {
      const inner = { ...w, tx }
      const next = clock(rng)
      const units = UNITS.filter(() => rng() < 0.7)
      for (const unit of units.length ? units : [UNITS[0]]) await oneSale(inner, rng, unit, next)
      const startOn = addDays(BASE, int(rng, 0, daysBetween(BASE, TODAY)))
      const c = { organizationId: w.org.id, entityId: w.victoria.id, startOn }
      const worked = await workedOutNow(tx, c)
      // Every line as the journal takes it, not just the sums (a kobo residue is its own line).
      await writeWorkedOut(tx, { ...c, userId: w.org.owner.id }, worked.lines)
      await cover(tx, c)
      expect(sums(worked.lines), `start ${startOn}`).toEqual(sums(await builderLines(tx, c)))
      const again = await cover(tx, c)
      expect(Object.values(again.written).every((n) => n === 0)).toBe(true)
      const reversals = await tx
        .select({ id: receiptReversals.id })
        .from(receiptReversals)
        .where(eq(receiptReversals.organizationId, w.org.id))
      seen = { lines: worked.lines.length, sales: units.length, reversed: reversals.length }
      throw new Rolled()
    })
    .catch((e: unknown) => {
      if (!(e instanceof Rolled)) throw e
    })
  return seen
}

describe('worked-out lines on real Postgres (property)', () => {
  it(
    `${CASES} seeded worlds: the worked-out lines equal the builders over the covered keys`,
    { timeout: 900_000 },
    () =>
      withRollback(async (tx) => {
        const w = await postingWorld(tx, { started: false })
        await w.reverseRule()
        await w.setTerms({ percent: '15.00', clause: null }, { percent: '10.00', clause: null })
        const rng = seeded(20_261_224)
        const seen: Seen[] = []
        for (let c = 0; c < CASES; c++) seen.push(await runCase(w, rng))
        // The seeds reach the paths that matter: lines, and reversals somewhere.
        expect(seen.some((s) => s.lines > 0)).toBe(true)
        expect(seen.some((s) => s.reversed > 0)).toBe(true)
      }),
  )
})
