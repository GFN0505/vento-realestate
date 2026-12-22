import { addDays } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { subscriptionCharges } from '@/db/schema'
import { logger } from '@/lib/logger'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { type RescheduleWorld, rescheduleWorld } from './reschedule.test-world'

// Property test on real Postgres (Sales slice 8 plan §8): seeded random sales (NGN and GBP at a
// random rate, 1–24 months, 30–60% deposit, 0–2 charges with either due), paid by random receipts
// allocated by Record receipt itself (oldest due first), one sometimes reversed (holes and
// part-paid rows), then rescheduled over 1–60 months from a date within 12 months, through the
// seam writer as the approval will (PR 2 has no request or decide yet). Every guard runs as at
// commit, and the money read agrees with the shared function's totals, to the kobo or penny.
//
// Each case runs in a savepoint that is rolled back, so A-02 is sold afresh every time. The
// default run (40, about 10 s) keeps the suite quick; `RESCHEDULE_CASES=200` runs the plan's 200.

const CASES = Number(process.env.RESCHEDULE_CASES ?? 40)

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
const kobo = (amount: string) => BigInt(amount.replace('.', ''))
const text = (k: bigint) => `${k / 100n}.${String(k % 100n).padStart(2, '0')}`
const sumK = (amounts: readonly string[]) => amounts.reduce((s, a) => s + kobo(a), 0n)

class Rolled extends Error {}

describe('reschedule on real Postgres (property)', () => {
  it(
    `${CASES} seeded cases pass every guard and keep the money read whole`,
    { timeout: 600_000 },
    () =>
      withRollback(async (tx) => {
        const w = await rescheduleWorld(tx)
        const rng = seeded(20_261_220)
        const seen: Seen[] = []
        let refused = 0
        const t0 = performance.now()
        for (let c = 0; c < CASES; c++) {
          const outcome = await runCase(tx, w, rng)
          if (outcome === 'refused') refused++
          else seen.push(outcome)
        }
        const count = (f: (s: Seen) => boolean) => seen.filter(f).length
        const tally = {
          ran: seen.length,
          refused,
          gbp: count((s) => s.gbp),
          charges: count((s) => s.charges),
          reversed: count((s) => s.reversed),
          withParts: count((s) => s.parts > 0),
          movedMany: count((s) => s.moved > 1),
        }
        logger.info('reschedule property (db)', {
          ...tally,
          ms: Math.round(performance.now() - t0),
        })
        // The seed reaches every shape: pound sales, charges, a reversal, split rows, several moves.
        for (const n of [
          tally.gbp,
          tally.charges,
          tally.reversed,
          tally.withParts,
          tally.movedMany,
        ]) {
          expect(n).toBeGreaterThan(0)
        }
        expect(tally.ran).toBeGreaterThan(CASES / 2)
      }),
  )
})

/** A case in a savepoint, always rolled back; checks inside throw before the rollback. */
type Seen = { gbp: boolean; charges: boolean; reversed: boolean; parts: number; moved: number }
type Outcome = 'refused' | Seen

async function runCase(tx: DbOrTx, w: RescheduleWorld, rng: Rng): Promise<Outcome> {
  let outcome: Outcome = 'refused'
  await tx
    .transaction(async () => {
      outcome = await checkedCase(tx, w, rng)
      throw new Rolled()
    })
    .catch((e: unknown) => {
      if (!(e instanceof Rolled)) throw e
    })
  w.forgetCharges()
  return outcome
}

async function checkedCase(tx: DbOrTx, w: RescheduleWorld, rng: Rng): Promise<Outcome> {
  const fx =
    rng() < 0.4
      ? `${int(rng, 1400, 2100)}.${String(int(rng, 0, 9999)).padStart(4, '0')}`
      : undefined
  const charges = Array.from({ length: int(rng, 0, 2) }, (_, i) => ({
    name: i === 0 ? 'Legal fee' : 'Survey fee',
    amount: text(BigInt(int(rng, 100_000, 200_000_000))),
    due: rng() < 0.5 ? ('with_deposit' as const) : ('with_last_instalment' as const),
  }))
  if (charges.length) await w.addCharges(charges)
  const sub = await w.offer('A-02', {
    ...(fx && { fx }),
    months: int(rng, 1, 24),
    depositPercent: `${int(rng, 30, 60)}.00`,
  })
  await w.pay(sub, (await w.moneyOf(sub)).depositAmount)
  const receipts: string[] = []
  for (let i = int(rng, 0, 3); i > 0; i--) {
    const left = kobo((await w.moneyOf(sub)).balance)
    if (left <= 1n) break
    const part = 1n + (left * BigInt(int(rng, 1, 600))) / 1000n
    receipts.push(await w.pay(sub, text(part > left ? left : part)))
  }
  const reversed = receipts[0] !== undefined && rng() < 0.3
  if (reversed && receipts[0]) await w.reverse(receipts[0])
  const before = await w.moneyOf(sub)
  const done = await w
    .reschedule(sub, { months: int(rng, 1, 60), nextDueOn: addDays(TODAY, int(rng, 0, 360)) })
    .catch((e: unknown) => {
      if (e instanceof Error && e.message.startsWith('no reschedule')) return null
      throw e
    })
  if (!done) return 'refused'
  const totals = done.built.totals
  if (!totals) throw new Error('no totals')
  const after = await w.moneyOf(sub)
  // The money read is whole: same total, received, balance; no credit; balance = the function's.
  expect(after).toMatchObject({
    contractTotal: before.contractTotal,
    received: before.received,
    balance: before.balance,
    credit: '0.00',
  })
  expect(totals.balance).toBe(before.balance)
  // Integer kobo, independently of decimal.js: new non-part rows = balance; parts = moves; the
  // live rows = contract total; each charge's live rows = its amount.
  const rows = done.built.rows
  expect(sumK(rows.filter((r) => !r.part).map((r) => r.amount))).toBe(kobo(before.balance))
  expect(sumK(rows.filter((r) => r.part).map((r) => r.amount))).toBe(
    sumK(done.facts.moves.map((m) => m.amount)),
  )
  const live = (await w.rows(sub)).filter((r) => !r.voidedAt)
  expect(sumK(live.map((r) => r.amount))).toBe(kobo(before.contractTotal))
  const byCharge = new Map<string, bigint>()
  for (const r of live) {
    if (r.subscriptionChargeId) {
      byCharge.set(
        r.subscriptionChargeId,
        (byCharge.get(r.subscriptionChargeId) ?? 0n) + kobo(r.amount),
      )
    }
  }
  const owed = await tx
    .select({ id: subscriptionCharges.id, amount: subscriptionCharges.amount })
    .from(subscriptionCharges)
    .where(eq(subscriptionCharges.subscriptionId, sub))
  expect(owed).toHaveLength(charges.length)
  for (const c of owed) expect(byCharge.get(c.id)).toBe(kobo(c.amount))
  return {
    gbp: fx !== undefined,
    charges: charges.length > 0,
    reversed,
    parts: rows.filter((r) => r.part).length,
    moved: done.applied.moved,
  }
}
