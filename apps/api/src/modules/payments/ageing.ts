import {
  type Currency,
  Decimal,
  OVERDUE_BUCKETS,
  type OverdueBucket,
  toMoneyString,
} from '@vento/shared'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { subscriptions } from '@/db/schema'
import { overdueRowsSql } from './money-read'
import { moneyScope, type ScopeCtx } from './receipt-access'

// Ageing (payments slice 4, Sales slice 7 plan §2), worked out on read and never stored (decision
// 0042): the SQL twins of `subscriptionMoney`'s `overdue` for lists, totals and Home. The same
// overdue rows (`overdueRowsSql`), so a parity test keeps them equal to the TS read model.
// Only `active` sales age: offered sales are Sales' own chase, completed ones can't be overdue,
// ended ones have no live rows.

/**
 * One subscription's (the alias `s`) overdue facts, as a lateral subquery with one row when
 * something is overdue and none otherwise: `amount` (Σ amount − paid over its overdue rows, in
 * the plan's currency), `oldest_due_on` (the earliest due date), `rows` (how many), and
 * `amount_ngn_approx` (the amount at the sale's own fixed rate, half up to the kobo; NGN as is).
 * Use as `cross join lateral ${overdueFactsSql(sql`s`, today)} as f`.
 */
export function overdueFactsSql(s: SQL, today: string): SQL {
  // Exact numeric × rate, rounded once: Postgres round() on numeric is half away from zero, the
  // same as Decimal.ROUND_HALF_UP for these positive amounts.
  return sql`(select sum(o.amount - o.paid)::numeric(14, 2) as amount,
      min(o.due_on) as oldest_due_on, count(*)::int as rows,
      round(sum(o.amount - o.paid) * coalesce(${s}.fx_rate, 1), 2)::numeric(14, 2)
        as amount_ngn_approx
    from (${overdueRowsSql(s, today)}) o
    having count(*) > 0)`
}

/** Days past due for an oldest due date (≥ 1 once overdue): the twin of `overdueBucket`'s days. */
export function overdueDaysSql(oldestDueOn: SQL, today: string): SQL<number> {
  return sql<number>`(${today}::date - ${oldestDueOn})`
}

/** The ageing bucket for an oldest due date: the twin of `overdueBucket` (1–30, 31–60, 61–90, 90+). */
export function bucketSql(oldestDueOn: SQL, today: string): SQL<OverdueBucket> {
  const days = overdueDaysSql(oldestDueOn, today)
  const [b30, b60, b90, older] = OVERDUE_BUCKETS
  return sql<OverdueBucket>`case when ${days} <= 30 then ${b30}
    when ${days} <= 60 then ${b60} when ${days} <= 90 then ${b90} else ${older} end`
}

export type OverdueTotals = {
  /** Σ in naira: NGN sales as they are, foreign ones at each sale's own fixed rate, rounded once. */
  amountNgnApprox: string
  /** True when a foreign sale is in the total: show "≈". */
  approximate: boolean
  sales: number
  buyers: number
  /** Per currency, NGN first, then A–Z. */
  byCurrency: { currency: Currency; amount: string; sales: number }[]
}

type TotalsRow = {
  currency: Currency
  sales: number
  amount: string
  ngn_exact: string
  buyers: number
}

/**
 * Overdue totals over the active sales the member reaches (company and project limits), narrowed
 * by `filter` (a condition on `subscriptions`: a company, a project). The naira figure sums each
 * sale's exact amount × its own rate and rounds once at the end (question 7: "≈" when foreign).
 */
export async function overdueTotals(
  db: DbOrTx,
  ctx: ScopeCtx,
  today: string,
  filter?: SQL,
): Promise<OverdueTotals> {
  const where = and(moneyScope(ctx), eq(subscriptions.status, 'active'), filter)
  const facts = overdueFactsSql(sql`"subscriptions"`, today)
  const { rows } = await db.execute<TotalsRow>(sql`
    with o as (
      select ${subscriptions.contactId} as contact_id, ${subscriptions.currency} as currency,
        f.amount, f.amount * coalesce(${subscriptions.fxRate}, 1) as ngn_exact
      from ${subscriptions} cross join lateral ${facts} as f
      where ${where})
    select currency, count(*)::int as sales, sum(amount)::text as amount,
      sum(ngn_exact)::text as ngn_exact,
      (select count(distinct contact_id) from o)::int as buyers
    from o group by currency`)
  const byCurrency = rows
    .map((r) => ({ currency: r.currency, amount: toMoneyString(r.amount), sales: r.sales }))
    .sort((a, b) =>
      a.currency === b.currency
        ? 0
        : a.currency === 'NGN'
          ? -1
          : b.currency === 'NGN'
            ? 1
            : a.currency.localeCompare(b.currency),
    )
  const ngn = rows.reduce((s, r) => s.plus(r.ngn_exact), new Decimal(0))
  return {
    amountNgnApprox: toMoneyString(ngn),
    approximate: rows.some((r) => r.currency !== 'NGN'),
    sales: rows.reduce((n, r) => n + r.sales, 0),
    buyers: rows[0]?.buyers ?? 0,
    byCurrency,
  }
}
