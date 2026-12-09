import { contractPrice, discountAmount, foreignAmount } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'

// The shared contract price maths against the 0056 checks, in Postgres (money review): 10,000
// seeded cases of list price, discount, plan change and FX rate must all pass the same
// expressions the subscriptions table checks. A mismatch would refuse a valid sale.

function rng(seed: number) {
  let x = seed
  return () => {
    x = (x * 1_103_515_245 + 12_345) % 2_147_483_648
    return x / 2_147_483_648
  }
}

const CASES = 10_000
const BATCH = 1_000

function cases() {
  const r = rng(20261209)
  return Array.from({ length: CASES }, () => {
    const listPrice = `${Math.floor(5_000_000 + r() * 495_000_000)}.${String(Math.floor(r() * 100)).padStart(2, '0')}`
    const discount = r() < 0.5 ? null : { kind: 'percent' as const, value: (r() * 15).toFixed(2) }
    const planChangePercent = (r() * 50 - 20).toFixed(2)
    const rate = r() < 0.4 ? null : (500 + r() * 2000).toFixed(r() < 0.5 ? 2 : 6)
    const d = discountAmount(listPrice, discount)
    const lines = contractPrice({ listPrice, discountAmount: d, planChangePercent })
    const contract = rate ? foreignAmount(lines.contractPriceNgn, rate) : lines.contractPriceNgn
    return { listPrice, d, planChangePercent, lines, rate, contract }
  })
}

describe('contract price parity with Postgres', () => {
  it('passes the subscriptions checks for 10,000 cases', { timeout: 60_000 }, async () => {
    const all = cases()
    let failures = 0
    for (let i = 0; i < all.length; i += BATCH) {
      const values = sql.join(
        all.slice(i, i + BATCH).map(
          (c) =>
            sql`(${c.listPrice}::numeric, ${c.d}::numeric, ${c.planChangePercent}::numeric,
              ${c.lines.planChangeAmount}::numeric, ${c.lines.contractPriceNgn}::numeric,
              ${c.contract}::numeric, ${c.rate}::numeric)`,
        ),
        sql`, `,
      )
      const { rows } = await db.execute<{ n: number }>(sql`
        select count(*)::int as n from (values ${values})
          as t(list, disc, pct, change, ngn, contract, rate)
        where not (
          t.change = round((t.list - t.disc) * t.pct / 100, 0)
          and t.ngn = t.list - t.disc + t.change and t.ngn > 0
          and t.contract > 0
          and case when t.rate is null then t.contract = t.ngn
            else (t.contract - 0.005) * t.rate <= t.ngn and t.ngn < (t.contract + 0.005) * t.rate
            end)`)
      failures += rows[0]?.n ?? 0
    }
    expect(failures).toBe(0)
  })
})
