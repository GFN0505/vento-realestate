import { addDays } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { subscriptionCharges } from '@/db/schema'
import { logger } from '@/lib/logger'
import { withRollback } from '@/test/db'
import { TODAY } from '../sales.test-world'
import type { ReschedulePayload } from './payload'
import { type SalesRescheduleWorld, salesRescheduleWorld } from './reschedule.test-world'

// Property test through the real procedures (Sales slice 8 plan §8, PR 3): PR 2's seeded sales
// (NGN and GBP at a random rate, 1–24 months, 30–60% deposit, 0–2 charges with either due, random
// receipts allocated oldest due first, one sometimes reversed), asked for by Grace with
// `sales.reschedules.request` and approved by Aisha with `approvals.decide`, then every deferred
// guard run as at commit. The money read stays whole, the record matches the request, and the
// live rows add up to the kobo or penny.
//
// Each case runs in a rolled-back savepoint, so A-02 is sold afresh. 40 cases by default;
// `RESCHEDULE_CASES=200` runs the plan's 200.

const CASES = Number(process.env.RESCHEDULE_CASES ?? 40)

/** mulberry32: the same "random" cases every run (PR 2's generator, another seed). */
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

/** The function's refusals of a random case: nothing to spread, or months or a date it won't take. */
const REFUSED = new Set(['nothing_left', 'only_charges_left', 'deposit_unpaid', 'too_small'])

class Rolled extends Error {}

type Seen = { gbp: boolean; charges: boolean; reversed: boolean; parts: number; moved: number }
type Outcome = 'refused' | Seen

describe('reschedule through request and decide (property)', () => {
  it(
    `${CASES} seeded cases are approved whole, or refused in the function's words`,
    { timeout: 900_000 },
    () =>
      withRollback(async (tx) => {
        const w = await salesRescheduleWorld(tx)
        await w.rule()
        const rng = seeded(20_261_222)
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
          moved: count((s) => s.moved > 0),
        }
        logger.info('reschedule property (request + decide)', {
          ...tally,
          ms: Math.round(performance.now() - t0),
        })
        for (const n of [tally.gbp, tally.charges, tally.reversed, tally.withParts, tally.moved]) {
          expect(n).toBeGreaterThan(0)
        }
        expect(tally.ran).toBeGreaterThan(CASES / 2)
      }),
  )
})

async function runCase(tx: DbOrTx, w: SalesRescheduleWorld, rng: Rng): Promise<Outcome> {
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

async function checkedCase(tx: DbOrTx, w: SalesRescheduleWorld, rng: Rng): Promise<Outcome> {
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
  const months = int(rng, 1, 60)
  const nextDueOn = addDays(TODAY, int(rng, 0, 360))
  const asked = await w.ask(sub, { months, nextDueOn }).catch((e: unknown) => {
    const reason = (e as { data?: { reason?: string } }).data?.reason
    if (reason && REFUSED.has(reason)) return null
    throw e
  })
  if (!asked) return 'refused'
  const p = (await w.request(asked.requestId))?.payload as ReschedulePayload
  // The request froze what it was asked: the balance as a 2-place string, and its NGN amount.
  expect(p.money.balance).toBe(before.balance)
  expect(p.money.balance).toMatch(/^\d+\.\d{2}$/)
  await w.approved(asked.requestId)
  const after = await w.moneyOf(sub)
  expect(after).toMatchObject({
    contractTotal: before.contractTotal,
    received: before.received,
    balance: before.balance,
    credit: '0.00',
  })
  const [record] = await w.records(sub)
  expect(record).toMatchObject({ fromVersion: 1, toVersion: 2, months, nextDueOn })
  expect(record?.rowsAfter).toEqual(p.after)
  // Integer kobo, independently of decimal.js: new non-part rows = balance; part rows = the
  // moves; the live rows = contract total; each charge's live rows = its amount.
  expect(sumK(p.after.filter((r) => !r.part).map((r) => r.amount))).toBe(kobo(before.balance))
  expect(sumK(p.after.filter((r) => r.part).map((r) => r.amount))).toBe(
    sumK(p.moves.map((m) => m.amount)),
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
  for (const c of owed) expect(byCharge.get(c.id)).toBe(kobo(c.amount))
  return {
    gbp: fx !== undefined,
    charges: charges.length > 0,
    reversed,
    parts: p.after.filter((r) => r.part).length,
    moved: p.moves.length,
  }
}
