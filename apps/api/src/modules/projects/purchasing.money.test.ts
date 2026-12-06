import { poTotals } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { purchaseOrderLines, purchaseOrders } from '@/db/schema'
import { isCheckViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { createPurchaseOrder } from '@/test/factories'
import { createPo } from './po.service'
import { cementPo, procurementWorld, TODAY } from './procurement.test-world'

// PO money against an independent calculation (plan §2 Invariants): every line rounds half up at
// the kobo, VAT rounds half up on the subtotal, and the database's own round() agrees with the
// shared poTotals. The hand calculation here uses bigint (no decimal library), so it can't share
// a bug with the code under test.

type Line = { quantity: string; rate: string }

/** "12.345" with `places` decimals → an integer count of the smallest unit. */
const scaled = (value: string, places: number): bigint => {
  const [whole = '0', fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(places, '0').slice(0, places))
}

const kobo = (n: bigint): string => `${n / 100n}.${String(n % 100n).padStart(2, '0')}`

/** quantity (1e-3) × rate (1e-2) is in 1e-5 naira; half up to 1e-2 is (x + 500) / 1000. */
const lineKobo = (l: Line): bigint => (scaled(l.quantity, 3) * scaled(l.rate, 2) + 500n) / 1000n

function byHand(lines: readonly Line[], vatPercent: string | null) {
  const subtotal = lines.reduce((s, l) => s + lineKobo(l), 0n)
  // vatPercent has 4 decimals ("7.5000"): kobo × rate(1e-4) ÷ 100 is in 1e-6 kobo.
  const vat = vatPercent === null ? 0n : (subtotal * scaled(vatPercent, 4) + 500_000n) / 1_000_000n
  return { subtotal: kobo(subtotal), vatAmount: kobo(vat), total: kobo(subtotal + vat) }
}

/** A small seeded generator (mulberry32), so the "random" cases are the same every run. */
function seeded(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

async function sqlRound(db: DbOrTx, l: Line): Promise<string> {
  const { rows } = await db.execute<{ amount: string }>(
    sql`select round(${l.quantity}::numeric * ${l.rate}::numeric, 2)::text as amount`,
  )
  return rows[0]?.amount ?? ''
}

describe('PO money against Postgres and a hand calculation', () => {
  it('rounds every x.xx5 line half up exactly as Postgres round() does', () =>
    withRollback(async (tx) => {
      const edges: Line[] = [
        { quantity: '0.005', rate: '1.00' },
        { quantity: '0.001', rate: '5.00' },
        { quantity: '0.004', rate: '1.00' },
        { quantity: '2.5', rate: '0.01' },
        { quantity: '1.005', rate: '1.00' },
        { quantity: '0.333', rate: '0.15' },
        { quantity: '999999.999', rate: '99999.99' },
      ]
      for (const l of edges) {
        const expected = await sqlRound(tx, l)
        expect(poTotals([l], null).subtotal, JSON.stringify(l)).toBe(expected)
        expect(kobo(lineKobo(l)), JSON.stringify(l)).toBe(expected)
      }
    }))

  it('rounds VAT half up at the kobo for subtotals sitting on a half kobo', () =>
    withRollback(async (tx) => {
      // 7.5% of ₦0.07 = 0.00525 (up to 0.01); of ₦0.06 = 0.0045 (down to 0.00); of ₦0.02 = 0.0015.
      for (const subtotal of [
        '0.01',
        '0.02',
        '0.06',
        '0.07',
        '0.10',
        '0.20',
        '1.01',
        '4651162.79',
      ]) {
        const line = { quantity: '1', rate: subtotal }
        const { rows } = await tx.execute<{ vat: string }>(
          sql`select round(${subtotal}::numeric * 7.5 / 100, 2)::text as vat`,
        )
        expect(poTotals([line], '7.5000').vatAmount, subtotal).toBe(rows[0]?.vat)
        expect(byHand([line], '7.5000').vatAmount, subtotal).toBe(rows[0]?.vat)
      }
    }))

  it('agrees with Postgres and the hand sum over 300 seeded random lines in sets of three', () =>
    withRollback(async (tx) => {
      const next = seeded(20261202)
      for (let set = 0; set < 100; set++) {
        const lines = Array.from({ length: 3 }, () => ({
          quantity: (1 + Math.floor(next() * 5_000_000) / 1000).toFixed(3),
          rate: (0.01 + Math.floor(next() * 5_000_000) / 100).toFixed(2),
        }))
        const totals = poTotals(lines, '7.5000')
        const hand = byHand(lines, '7.5000')
        expect(totals).toEqual(hand)
        const sqlSum = await tx.execute<{ s: string }>(
          sql`select (${sql.join(
            lines.map((l) => sql`round(${l.quantity}::numeric * ${l.rate}::numeric, 2)`),
            sql` + `,
          )})::text as s`,
        )
        expect(totals.subtotal).toBe(sqlSum.rows[0]?.s)
      }
    }))

  it('totals a 100-line PO to the kobo, stored lines and header agreeing with a hand sum', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const maker = await w.ctxOf(w.kunle.user)
      // Every third line's amount sits on a half kobo (quantity k.005 at an odd whole-naira rate).
      const lines = Array.from({ length: 100 }, (_, i) =>
        i % 3 === 0
          ? { quantity: `${i}.005`, rate: `${2 * i + 1}.00` }
          : {
              quantity: `${(i % 9) + 1}.${String(i * 7)
                .padStart(3, '0')
                .slice(-3)}`,
              rate: `${100 + i}.${String((i * 13) % 100).padStart(2, '0')}`,
            },
      )
      const po = await createPo(
        maker,
        cementPo(w, {
          lines: lines.map((l, i) => ({
            phaseId: w.vg.phaseOf('substructure').id,
            kind: 'goods' as const,
            description: `Item ${i + 1}`,
            unit: 'nr',
            ...l,
          })),
        }),
        TODAY,
      )
      const hand = byHand(lines, '7.5000')
      expect(po).toMatchObject({
        subtotal: hand.subtotal,
        vat: { rate: '7.5000', amount: hand.vatAmount },
        total: hand.total,
      })
      const stored = await tx
        .select({ amount: purchaseOrderLines.amount })
        .from(purchaseOrderLines)
        .where(eq(purchaseOrderLines.purchaseOrderId, po.id))
      expect(stored).toHaveLength(100)
      expect(kobo(stored.reduce((s, l) => s + scaled(l.amount, 2), 0n))).toBe(po.subtotal)
      // The half-kobo lines really are half-kobo (so the rounding was exercised).
      const halves = lines.filter(
        (l) => (scaled(l.quantity, 3) * scaled(l.rate, 2)) % 1000n === 500n,
      )
      expect(halves.length).toBeGreaterThanOrEqual(34)
    }))

  it('keeps the total when the vendor is not VAT registered: subtotal only, no VAT rule stored', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, { ...w.bua, vatRegistered: false })
      const [row] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id))
      expect(row).toMatchObject({
        vatAmount: '0.00',
        vatRate: null,
        vatRuleId: null,
        total: row?.subtotal,
        currency: 'NGN',
      })
    }))
})

describe('the money checks in the database', () => {
  const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
    tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

  it('refuses a line whose amount is not round(quantity × rate, 2), by one kobo', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua)
      const error = await attempt(tx, (i) =>
        i
          .update(purchaseOrderLines)
          .set({ amount: '19600000.01' })
          .where(eq(purchaseOrderLines.purchaseOrderId, po.id)),
      )
      expect(isCheckViolation(error, 'purchase_order_lines_amount')).toBe(true)
    }))

  it('refuses a total that is not subtotal + VAT, and a currency other than NGN', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua)
      const total = await attempt(tx, (i) =>
        i.update(purchaseOrders).set({ total: '1.00' }).where(eq(purchaseOrders.id, po.id)),
      )
      expect(isCheckViolation(total, 'purchase_orders_total')).toBe(true)
      const currency = await attempt(tx, (i) =>
        i.update(purchaseOrders).set({ currency: 'USD' }).where(eq(purchaseOrders.id, po.id)),
      )
      expect(isCheckViolation(currency, 'purchase_orders_currency_ngn')).toBe(true)
    }))

  it('refuses a zero or negative quantity and rate on a line', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua)
      const where = eq(purchaseOrderLines.purchaseOrderId, po.id)
      const zeroQuantity = await attempt(tx, (i) =>
        i.update(purchaseOrderLines).set({ quantity: '0', amount: '0.00' }).where(where),
      )
      expect(isCheckViolation(zeroQuantity, 'purchase_order_lines_quantity_positive')).toBe(true)
      const zeroRate = await attempt(tx, (i) =>
        i.update(purchaseOrderLines).set({ rate: '0', amount: '0.00' }).where(where),
      )
      expect(isCheckViolation(zeroRate, 'purchase_order_lines_rate_positive')).toBe(true)
    }))
})
