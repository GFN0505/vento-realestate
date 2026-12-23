import {
  type Currency,
  Decimal,
  OVERDUE_BUCKETS,
  type OverdueBucket,
  toMoneyString,
} from '@vento/shared'
import { and, type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { subscriptions } from '@/db/schema'
import { dueSoonRowsSql, overdueRowsSql } from './money-read'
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
 * Use as `cross join lateral ${overdueFactsSql(sql`s`, today)} as f`. Whatever the sale's status:
 * lists, totals and Home use `activeOverdueFactsSql`, the one place the active rule lives.
 */
export function overdueFactsSql(s: SQL, today: string): SQL {
  return factsSql(s, today, sql`true`)
}

/** `overdueFactsSql` for an `active` sale only (no row otherwise): what ages (plan §2). */
export function activeOverdueFactsSql(s: SQL, today: string): SQL {
  return factsSql(s, today, sql`${s}.status = 'active'`)
}

function factsSql(s: SQL, today: string, when: SQL): SQL {
  // Exact numeric × rate, rounded once per sale: Postgres round() on numeric is half away from
  // zero, the same as Decimal.ROUND_HALF_UP for these positive amounts.
  return sql`(select sum(od_rows.amount - od_rows.paid)::numeric(14, 2) as amount,
      min(od_rows.due_on) as oldest_due_on, count(*)::int as rows,
      round(sum(od_rows.amount - od_rows.paid) * coalesce(${s}.fx_rate, 1), 2)::numeric(14, 2)
        as amount_ngn_approx
    from (${overdueRowsSql(s, today)}) od_rows
    where ${when}
    having count(*) > 0)`
}

/**
 * One `active` sale's (the alias `s`) *due this week* facts (Finance slice 1), as a lateral
 * subquery with one row when something falls due from today to 7 days on and none otherwise:
 * `amount` (Σ amount − paid over those rows, a part-paid row by its remainder), `first_due_on`,
 * `rows`, and `amount_ngn_approx` (at the sale's own fixed rate, half up to the kobo). The twin of
 * the shared `dueSoonOf`. Use as `left join lateral ${activeDueSoonFactsSql(sql`s`, today)} as d
 * on true` beside `activeOverdueFactsSql`.
 */
export function activeDueSoonFactsSql(s: SQL, today: string): SQL {
  return sql`(select sum(ds_rows.amount - ds_rows.paid)::numeric(14, 2) as amount,
      min(ds_rows.due_on) as first_due_on, count(*)::int as rows,
      round(sum(ds_rows.amount - ds_rows.paid) * coalesce(${s}.fx_rate, 1), 2)::numeric(14, 2)
        as amount_ngn_approx
    from (${dueSoonRowsSql(s, today)}) ds_rows
    where ${s}.status = 'active'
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
  /**
   * Σ in naira of each sale's rounded figure (NGN as is, foreign at the sale's own fixed rate),
   * so the headline is the sum of the rows a list shows (owner, 15 Dec 2026).
   */
  amountNgnApprox: string
  /** True when a foreign sale is in the total: show "≈". */
  approximate: boolean
  sales: number
  buyers: number
  /** Per currency, NGN first, then A–Z. */
  byCurrency: { currency: Currency; amount: string; sales: number }[]
}

/** One currency's overdue sales: what `overdueTotalsQuery` (and Sales' own lists) select. */
export type OverdueTotalsRow = {
  currency: Currency
  sales: number
  amount: string
  ngn: string
  /** Distinct buyers over every currency (the same on each row). */
  buyers: number
}

/** The overdue-totals query: one row per currency over the scope's active overdue sales. */
export function overdueTotalsQuery(ctx: ScopeCtx, today: string, filter?: SQL): SQL {
  const where = and(moneyScope(ctx), filter)
  const facts = activeOverdueFactsSql(sql`"subscriptions"`, today)
  return sql`
    with overdue_sales as (
      select ${subscriptions.contactId} as contact_id, ${subscriptions.currency} as currency,
        f.amount, f.amount_ngn_approx
      from ${subscriptions} cross join lateral ${facts} as f
      where ${where})
    select currency, count(*)::int as sales, sum(amount)::text as amount,
      sum(amount_ngn_approx)::text as ngn,
      (select count(distinct contact_id) from overdue_sales)::int as buyers
    from overdue_sales group by currency`
}

/**
 * Overdue totals over the active sales the member reaches (company and project limits), narrowed
 * by `filter` (a condition on `subscriptions`: a company, a project). The naira figure sums each
 * sale's rounded naira figure (question 7: "≈" when foreign).
 */
export async function overdueTotals(
  db: DbOrTx,
  ctx: ScopeCtx,
  today: string,
  filter?: SQL,
): Promise<OverdueTotals> {
  const { rows } = await db.execute<OverdueTotalsRow>(overdueTotalsQuery(ctx, today, filter))
  return toOverdueTotals(rows)
}

/** Per-currency lines in the order every money figure shows them: NGN first, then A–Z. */
export function nairaFirst(a: { currency: string }, b: { currency: string }): number {
  return a.currency === b.currency
    ? 0
    : a.currency === 'NGN'
      ? -1
      : b.currency === 'NGN'
        ? 1
        : a.currency.localeCompare(b.currency)
}

/** The totals from one row per currency: NGN first, the naira figures summed exactly. */
export function toOverdueTotals(rows: readonly OverdueTotalsRow[]): OverdueTotals {
  const byCurrency = rows
    .map((r) => ({ currency: r.currency, amount: toMoneyString(r.amount), sales: r.sales }))
    .sort(nairaFirst)
  const ngn = rows.reduce((s, r) => s.plus(r.ngn), new Decimal(0))
  return {
    amountNgnApprox: toMoneyString(ngn),
    approximate: rows.some((r) => r.currency !== 'NGN'),
    sales: rows.reduce((n, r) => n + r.sales, 0),
    buyers: rows[0]?.buyers ?? 0,
    byCurrency,
  }
}
