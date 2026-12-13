import {
  amountNgn,
  Decimal,
  type HoldReason,
  type ReceiptDraft,
  type StatutoryCode,
  toMoneyString,
} from '@vento/shared'
import { and, asc, eq, gte, ne, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { receipts } from '@/db/schema'
import { badRequest } from '@/lib/errors'
import { findRuleOn, rulesFrom, type StatutoryRule } from '@/platform/statutory'

// The AML cash hold (spec *Large cash*; owner 13 Dec 2026 for structuring and the FX check). Only
// cash is held, and held cash still counts on the balance. In order:
// - `cash_limit`: this receipt alone is at or above the statutory limit for the payer's kind on
//   the day it was received (or no rule covers the day: the cautious act);
// - `structuring`: the buyer's cash that day, not reversed, with this receipt, reaches the limit;
// - `fx_rate`: foreign cash whose typed rate is more than the FX tolerance off the sale's rate.
// Foreign cash is measured in naira at the HIGHER of the typed and the sale's rate, so a low typed
// rate can't slip cash under the limit. The caller holds the subscription lock (decision 0042).

export type PayerKind = 'individual' | 'company'

export function cashRuleCode(kind: PayerKind): StatutoryCode {
  return kind === 'company' ? 'aml.cash_limit_company' : 'aml.cash_limit_individual'
}

export function cashRuleOn(
  db: DbOrTx,
  kind: PayerKind,
  day: string,
): Promise<StatutoryRule | null> {
  return findRuleOn(db, cashRuleCode(kind), day)
}

export type CashHold =
  | { held: false; rule: null; reason: null }
  | { held: true; rule: StatutoryRule | null; reason: HoldReason }

const NOT_HELD: CashHold = { held: false, rule: null, reason: null }

export type CashFacts = {
  organizationId: string
  contactId: string
  method: string
  /** In the plan's currency. */
  amount: string
  receivedOn: string
  payer: PayerKind
  /** Foreign plans: the typed rate and the sale's stored rate; null for NGN. */
  fx: { typed: string; sale: string; tolerancePercent: string } | null
}

/** Naira for a foreign amount, refused (not a 500) when it can't be stored. */
export function ngnOrRefuse(amount: string, rate: string): string {
  try {
    return amountNgn(amount, rate)
  } catch (error) {
    if (error instanceof RangeError) {
      throw badRequest(
        'amount_too_large',
        'That amount is too large in naira. Check the amount and the rate.',
      )
    }
    throw error
  }
}

/** The naira the hold measures: at the higher of the typed and the sale's rate. */
export function holdNgn(facts: Pick<CashFacts, 'amount' | 'fx'>): string {
  if (!facts.fx) return facts.amount
  const higher = Decimal.max(facts.fx.typed, facts.fx.sale).toString()
  return ngnOrRefuse(facts.amount, higher)
}

/** Whether the typed rate is more than the tolerance away from the sale's rate. */
export function rateOff(fx: NonNullable<CashFacts['fx']>): boolean {
  const sale = new Decimal(fx.sale)
  if (sale.lte(0)) return true
  const off = new Decimal(fx.typed).minus(sale).abs().div(sale).times(100)
  return off.gt(fx.tolerancePercent)
}

/** The buyer's counted cash in naira on one day (receipts not reversed). */
async function sameDayCashNgn(db: DbOrTx, facts: CashFacts): Promise<string> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${receipts.amountNgn}), 0)::text` })
    .from(receipts)
    .where(
      and(
        eq(receipts.organizationId, facts.organizationId),
        eq(receipts.contactId, facts.contactId),
        eq(receipts.receivedOn, facts.receivedOn),
        eq(receipts.method, 'cash'),
        ne(receipts.status, 'reversed'),
      ),
    )
  return row?.total ?? '0'
}

export async function cashHold(db: DbOrTx, facts: CashFacts): Promise<CashHold> {
  if (facts.method !== 'cash') return NOT_HELD
  const rule = await cashRuleOn(db, facts.payer, facts.receivedOn)
  if (!rule) return { held: true, rule: null, reason: 'cash_limit' }
  const ngn = holdNgn(facts)
  if (new Decimal(ngn).gte(rule.value)) return { held: true, rule, reason: 'cash_limit' }
  const day = new Decimal(await sameDayCashNgn(db, facts)).plus(ngn)
  if (day.gte(rule.value)) return { held: true, rule, reason: 'structuring' }
  if (facts.fx && rateOff(facts.fx)) return { held: true, rule, reason: 'fx_rate' }
  return NOT_HELD
}

/**
 * What Record receipt needs to warn as `cashHold` will decide (review, PR 7): the limit's versions
 * from the sale's date, the buyer's counted cash per day since then (the same sum as
 * `sameDayCashNgn`), and a foreign sale's rate with the tolerance. Read-only; the hold itself is
 * decided again under the locks when the receipt is recorded.
 */
export async function amlDraft(
  db: DbOrTx,
  facts: {
    organizationId: string
    contactId: string
    payer: PayerKind
    from: string
    saleRate: string | null
    tolerancePercent: () => Promise<string>
  },
): Promise<ReceiptDraft['aml']> {
  const [limits, days, tolerance] = await Promise.all([
    rulesFrom(db, cashRuleCode(facts.payer), facts.from),
    db
      .select({
        day: receipts.receivedOn,
        ngn: sql<string>`coalesce(sum(${receipts.amountNgn}), 0)::text`,
      })
      .from(receipts)
      .where(
        and(
          eq(receipts.organizationId, facts.organizationId),
          eq(receipts.contactId, facts.contactId),
          gte(receipts.receivedOn, facts.from),
          eq(receipts.method, 'cash'),
          ne(receipts.status, 'reversed'),
        ),
      )
      .groupBy(receipts.receivedOn)
      .orderBy(asc(receipts.receivedOn)),
    facts.saleRate ? facts.tolerancePercent() : Promise.resolve(null),
  ])
  return {
    cashLimits: limits.map((r) => ({
      from: r.effectiveFrom,
      to: r.effectiveTo,
      limitNgn: toMoneyString(r.value),
    })),
    cashByDay: days.map((d) => ({ day: d.day, ngn: toMoneyString(d.ngn) })),
    saleRate: facts.saleRate,
    fxTolerancePercent: tolerance,
  }
}
