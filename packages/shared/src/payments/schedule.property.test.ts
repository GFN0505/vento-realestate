import { describe, expect, it } from 'vitest'
import { buildSchedule } from './schedule'
import { scheduleInput } from './schedule-schema'

// Property tests (spec acceptance, plan §4): 10,000 seeded cases, prices to ₦10,000,000,000,
// deposits from the minimum to 100%, 1–120 months, NGN and GBP. The expected figures are worked
// out again here in integer kobo (BigInt), independently of decimal.js, so a rounding slip in
// either would show.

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

const int = (rng: () => number, min: number, max: number) =>
  min + Math.floor(rng() * (max - min + 1))

/** Up to 10^12 kobo (₦10bn), log-spread so small prices (and the refusal) come up too. */
function priceKobo(rng: () => number): bigint {
  const digits = int(rng, 3, 12)
  const high = BigInt(int(rng, 0, 999_999))
  const low = BigInt(int(rng, 0, 999_999))
  const kobo = ((high * 1_000_000n + low) % 10n ** BigInt(digits)) + 1n
  return kobo > 1_000_000_000_000n ? 1_000_000_000_000n : kobo
}

const text = (kobo: bigint) => `${kobo / 100n}.${String(kobo % 100n).padStart(2, '0')}`
const kobo = (amount: string) => BigInt(amount.replace('.', ''))
const percentText = (basisPoints: number) =>
  `${Math.floor(basisPoints / 100)}.${String(basisPoints % 100).padStart(2, '0')}`
/** price × bp ÷ 10,000, half up to the kobo. */
const share = (price: bigint, bp: number) => (price * BigInt(bp) * 2n + 10_000n) / 20_000n

type Case = ReturnType<typeof makeCase>

function makeCase(rng: () => number) {
  const price = priceKobo(rng)
  const minBp = int(rng, 100, 10_000)
  const byAmount = rng() < 0.3
  const depositBp = int(rng, minBp, 10_000)
  const minimum = share(price, minBp)
  const depositKobo = byAmount
    ? minimum + BigInt(Math.floor(rng() * Number(price - minimum + 1n)))
    : share(price, depositBp)
  const months = int(rng, 1, 120)
  const charges =
    rng() < 0.5
      ? []
      : [
          {
            label: 'Legal fee',
            amount: text(BigInt(int(rng, 1, 50_000_000))),
            due: 'with_deposit',
          },
          {
            label: 'Service charge',
            amount: text(BigInt(int(rng, 1, 9_000_000))),
            due: 'with_last_instalment',
          },
        ]
  const input = scheduleInput.parse({
    contractPrice: text(price),
    currency: rng() < 0.5 ? 'NGN' : 'GBP',
    depositMinPercent: percentText(minBp),
    maxMonths: months,
    deposit: byAmount
      ? { by: 'amount', amount: text(depositKobo) }
      : { by: 'percent', percent: percentText(depositBp) },
    // A deposit of the whole price takes 0 months (more is refused, a unit test covers it).
    months: depositKobo === price ? 0 : months,
    depositDueOn: '2027-01-31',
    charges,
  })
  return { input, price, depositKobo, months }
}

/** What the last instalment would be: R − ceil(R ÷ N, whole units) × (N − 1). */
function expectedLast(c: Case): bigint {
  const r = c.price - c.depositKobo
  if (c.months === 1) return r
  const unit = 100n * BigInt(c.months)
  const regular = ((r + unit - 1n) / unit) * 100n
  return r - regular * BigInt(c.months - 1)
}

describe('buildSchedule properties (10,000 seeded cases)', () => {
  it('sums exactly, keeps regular instalments equal, the last short and above 0, and refuses only when it would not be', () => {
    const rng = seeded(20261208)
    let refused = 0
    let fullPayments = 0
    for (let i = 0; i < 10_000; i++) {
      const c = makeCase(rng)
      const result = buildSchedule(c.input)
      const remainder = c.price - c.depositKobo
      if (c.depositKobo === 0n) {
        // A minimum that rounds to ₦0.00 on a tiny price: no ₦0 row is ever made.
        expect(
          result.errors.map((e) => e.field),
          `case ${i}`,
        ).toEqual(['deposit'])
        continue
      }
      if (remainder === 0n) {
        expect(result.errors, `case ${i}`).toEqual([])
        expect(result.totals?.fullPayment).toBe(true)
        fullPayments++
        continue
      }
      const last = expectedLast(c)
      if (last <= 0n) {
        expect(
          result.errors.map((e) => e.field),
          `case ${i}`,
        ).toEqual(['months'])
        refused++
        continue
      }
      expect(result.errors, `case ${i}`).toEqual([])
      const rows = result.rows
      const charges = c.input.charges.reduce((s, x) => s + kobo(x.amount), 0n)
      expect(
        rows.reduce((s, r) => s + kobo(r.amount), 0n),
        `case ${i}`,
      ).toBe(c.price + charges)
      expect(result.totals?.total).toBe(text(c.price + charges))
      expect(kobo(rows[0]?.amount ?? '0')).toBe(c.depositKobo)
      const instalments = rows.filter((r) => r.kind === 'instalment').map((r) => kobo(r.amount))
      expect(instalments).toHaveLength(c.months)
      const regular = instalments.slice(0, -1)
      const lastRow = instalments.at(-1) ?? 0n
      expect(new Set(regular).size, `case ${i}`).toBeLessThanOrEqual(1)
      for (const r of regular) expect(r % 100n, `case ${i}: whole units`).toBe(0n)
      expect(lastRow).toBe(last)
      expect(lastRow > 0n).toBe(true)
      if (regular[0] !== undefined) expect(lastRow <= regular[0], `case ${i}`).toBe(true)
      expect(rows.every((r) => kobo(r.amount) > 0n)).toBe(true)
      const dates = rows.map((r) => r.dueOn)
      expect([...dates].sort()).toEqual(dates)
    }
    // The generator reaches every branch, so the properties above aren't vacuous.
    expect(refused).toBeGreaterThan(0)
    expect(fullPayments).toBeGreaterThan(0)
  }, 60_000)
})
