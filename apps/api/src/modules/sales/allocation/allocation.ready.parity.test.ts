import { type AllocationNotReadyReason, Decimal, percentPaid } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { statutoryRules, subscriptions } from '@/db/schema'
import { paidAtLeastSql, subscriptionMoney } from '@/modules/payments/seam'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { sourceOfFundsAt } from '../kyc-sql'
import { salesRules } from '../sales-settings.service'
import { type AllocationWorld, allocationWorld, TO_FIFTY } from './allocation.test-world'
import { allocationFactsOf, allocationReadySql, allocationVerdict } from './ready'

// Readiness parity (slice 6 plan §8, decision 0049): the service rule and its SQL twin agree on
// every condition of the grid, and `clearedPaidAtLeastSql` rounds exactly as `percentPaid`.

async function bothRules(w: AllocationWorld) {
  const tx = w.tx
  const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.id, w.sub))
  if (!sub) throw new Error('no sale')
  const money = (await subscriptionMoney(tx, w.org.id, [sub], TODAY)).get(sub.id)
  if (!money) throw new Error('no money')
  const { allocationThresholdPercent: threshold } = await salesRules(tx, w.org.id)
  const ctx = await contextFor(tx, w.org.owner, w.org)
  const verdict = allocationVerdict(await allocationFactsOf(tx, ctx, sub, money, threshold, TODAY))
  const sof = await sourceOfFundsAt(tx, TODAY)
  const [row] = await tx
    .select({ ready: allocationReadySql(TODAY, threshold, sof) })
    .from(subscriptions)
    .where(eq(subscriptions.id, sub.id))
  return { reason: verdict?.reason ?? null, sqlReady: row?.ready }
}

/**
 * Compliance confirms the ₦ source-of-funds threshold at `value` (as a data migration would). A
 * rule keeps its value by guard, so the test moves it with triggers off.
 */
const sofRule = (w: AllocationWorld, value: string) =>
  w.bypass(() =>
    w.tx
      .update(statutoryRules)
      .set({ value, verifiedAt: new Date(), verifiedBy: 'compliance@vento.ng' })
      .where(eq(statutoryRules.code, 'aml.source_of_funds_threshold')),
  )

type Case = [string, (w: AllocationWorld) => Promise<unknown>, AllocationNotReadyReason | null]

const grid: Case[] = [
  ['30% (deposit only)', async () => {}, 'below_threshold'],
  ['49%', (w) => w.pay('16150000.00'), 'below_threshold'],
  ['exactly 50%', (w) => w.pay(TO_FIFTY), null],
  ['51%', (w) => w.pay('17850000.00'), null],
  [
    'held cash taking 52% down to 45% cleared',
    async (w) => {
      await w.pay('12750000.00')
      await w.pay('6000000.00', { method: 'cash', reference: 'CASH-HELD' })
    },
    'held_cash',
  ],
  [
    'KYC pending',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.setKyc({ status: 'pending' })
    },
    'kyc',
  ],
  [
    'KYC flagged',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.setKyc({ status: 'flagged' })
    },
    'kyc',
  ],
  [
    'an expired passport',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.setKyc({ idType: 'passport', idExpiresOn: '2026-01-01' })
    },
    'kyc',
  ],
  [
    'source of funds missing (no verified rule: always asked)',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.setKyc({ sourceOfFunds: null })
    },
    'kyc',
  ],
  [
    'overdue by one day',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.makeOverdue(1)
    },
    'overdue',
  ],
  [
    'blocked land',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.caveat()
    },
    'blocked',
  ],
  [
    'placeholder terms',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.dropTerms()
    },
    'terms_placeholder',
  ],
  [
    'archived project',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.archiveProject()
    },
    'closed',
  ],
  [
    'no source of funds, the sale below the verified threshold',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.setKyc({ sourceOfFunds: null })
      await sofRule(w, '85000000.0100')
    },
    null,
  ],
  [
    'no source of funds, the sale at the verified threshold',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.setKyc({ sourceOfFunds: null })
      await sofRule(w, '85000000.0000')
    },
    'kyc',
  ],
  [
    'a passport expiring today',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.setKyc({ idType: 'passport', idExpiresOn: TODAY })
    },
    null,
  ],
  [
    'archived company',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.bypass(() =>
        w.tx.execute(
          sql`update entities set status = 'archived', archived_at = now() where id = ${w.victoria.id}`,
        ),
      )
    },
    'closed',
  ],
  [
    'the unit not subscribed, with no allocation',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.bypass(() =>
        w.tx.execute(sql`update units set status = 'available'
          where id = (select unit_id from subscriptions where id = ${w.sub})`),
      )
    },
    'allocated',
  ],
  ['completed (100%)', (w) => w.pay('59500000.00'), null],
  [
    'already allocated',
    async (w) => {
      await w.pay(TO_FIFTY)
      await w.allocate({ emailLetter: false })
    },
    'allocated',
  ],
]

describe('allocation readiness parity', { timeout: 60_000 }, () => {
  it.each(grid)('%s', (_, arrange, reason) =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      await arrange(w)
      const out = await bothRules(w)
      expect(out.reason).toBe(reason)
      expect(out.sqlReady).toBe(reason === null)
    }),
  )

  it('reads a GBP sale at 55% cleared as ready in both, and at 45% as not', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const gbp = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.id, gbp))
      if (!sub) throw new Error('no sale')
      const money = (await subscriptionMoney(tx, w.org.id, [sub], TODAY)).get(gbp)
      if (!money) throw new Error('no money')
      const part = (p: number) =>
        new Decimal(money.contractTotal).times(p).div(100).toDecimalPlaces(2, Decimal.ROUND_UP)
      const gbpPay = (amount: string, reference: string) =>
        w.record(w.tunde.user, gbp, amount, {
          currency: 'GBP',
          account: w.vgGbp,
          method: 'foreign_transfer',
          reference,
          fx: { rate: '1960', source: 'cbn_official', date: TODAY },
        })
      await gbpPay(part(45).toFixed(2), 'SW-1')
      expect(await bothRules({ ...w, sub: gbp })).toEqual({
        reason: 'below_threshold',
        sqlReady: false,
      })
      await gbpPay(part(55).minus(part(45)).toFixed(2), 'SW-2')
      expect(await bothRules({ ...w, sub: gbp })).toEqual({ reason: null, sqlReady: true })
    }))

  it('reads an offer as not sold in both', () =>
    withRollback(async (tx) => {
      const w = await allocationWorld(tx)
      const offer = await w.offer('A-03', w.chidi.id)
      const out = await bothRules({ ...w, sub: offer })
      expect(out).toEqual({ reason: 'not_sold', sqlReady: false })
    }))
})

/** A deterministic stream (mulberry32), so a failure can be replayed. */
function random(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('clearedPaidAtLeastSql rounding', () => {
  it('matches percentPaid for 10,000 random totals and amounts', () =>
    withRollback(async (tx) => {
      const next = random(20261215)
      const cases = Array.from({ length: 10_000 }, () => {
        const total = new Decimal(Math.floor(next() * 1e12) + 1).div(100)
        // Around the boundaries too: exact multiples of 1% of the total.
        const paid =
          next() < 0.3
            ? total
                .times(Math.floor(next() * 101))
                .div(100)
                .toDecimalPlaces(2, Decimal.ROUND_DOWN)
            : total.times(next() * 1.1).toDecimalPlaces(2, Decimal.ROUND_DOWN)
        const percent = Math.floor(next() * 100) + 1
        return { total: total.toFixed(2), paid: paid.toFixed(2), percent }
      })
      // clearedPaidAtLeastSql's comparison, one percent at a time, over a VALUES list.
      const mismatches: typeof cases = []
      for (let percent = 1; percent <= 100; percent++) {
        const some = cases.map((c, i) => ({ ...c, i })).filter((c) => c.percent === percent)
        if (some.length === 0) continue
        const values = sql.join(
          some.map((c) => sql`(${c.i}::int, ${c.total}::numeric, ${c.paid}::numeric)`),
          sql`, `,
        )
        const { rows } = await tx.execute<{ i: number; ok: boolean }>(sql`
          select v.i, ${paidAtLeastSql(sql`v.p`, sql`v.t`, percent)} as ok
          from (values ${values}) v(i, t, p)`)
        const ok = new Map(rows.map((r) => [r.i, r.ok]))
        for (const c of some) {
          if (percentPaid(c.paid, c.total) >= percent !== ok.get(c.i)) mismatches.push(c)
        }
      }
      expect(mismatches).toEqual([])
      expect(() => paidAtLeastSql(sql`p`, sql`t`, 0)).toThrow()
      expect(() => paidAtLeastSql(sql`p`, sql`t`, 50.5)).toThrow()
    }))
})
