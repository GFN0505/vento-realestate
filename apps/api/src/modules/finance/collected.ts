import { type Currency, Decimal, type MonthFigure, toMoneyString } from '@vento/shared'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { entities, receipts, subscriptions } from '@/db/schema'
import type { ScopeCtx } from '@/modules/payments/receipt-access'
import { countedReceiptsWhere } from '@/modules/payments/receipts-read'
import { nairaFirst } from '@/modules/payments/seam'

// Collected (Finance slice 1 §2): counted receipts (numbered, not reversed, held cash counts) by
// company and currency, for one Lagos month and optionally the one before, in one statement. The
// overview's Collected tile and Home's *Collected this month* both read this SQL, and its rule is
// Receipts' month line (`countedReceiptsWhere`), so the tile and the page it opens agree to the
// kobo. Each receipt's naira is its own recorded `amount_ngn` (exact, never revalued).

/** Calendar days, both ends included. */
export type DayRange = { from: string; to: string }

export type CollectedRow = {
  entityId: string
  entityName: string
  currency: Currency
  /** The month asked for. */
  current: CollectedSums
  /** The month before (zeros when none was asked for). */
  previous: CollectedSums
}

type CollectedSums = { amount: string; ngn: string; held: string; count: number }

/**
 * One row per (company, currency) with receipts in either range, within the member's companies
 * and projects, narrowed by `filter` (a condition on `subscriptions` or `receipts`).
 */
export async function collectedRows(
  db: DbOrTx,
  ctx: ScopeCtx,
  filter: SQL | undefined,
  current: DayRange,
  previous: DayRange | null = null,
): Promise<CollectedRow[]> {
  const inCurrent = sql`${receipts.receivedOn} >= ${current.from}::date and ${receipts.receivedOn} <= ${current.to}::date`
  const inPrevious = previous
    ? sql`${receipts.receivedOn} >= ${previous.from}::date and ${receipts.receivedOn} <= ${previous.to}::date`
    : sql`false`
  const held = sql`${receipts.status} = 'held'`
  const sums = (when: SQL) => ({
    amount: sql<string>`coalesce(sum(${receipts.amount}) filter (where ${when}), 0)::text`,
    ngn: sql<string>`coalesce(sum(${receipts.amountNgn}) filter (where ${when}), 0)::text`,
    held: sql<string>`coalesce(sum(${receipts.amountNgn}) filter (where ${when} and ${held}), 0)::text`,
    count: sql<number>`(count(*) filter (where ${when}))::int`,
  })
  const from = previous && previous.from < current.from ? previous.from : current.from
  const rows = await db
    .select({
      entityId: receipts.entityId,
      entityName: entities.name,
      currency: receipts.currency,
      current: sums(inCurrent),
      previous: sums(inPrevious),
    })
    .from(receipts)
    .innerJoin(
      subscriptions,
      and(
        eq(subscriptions.organizationId, receipts.organizationId),
        eq(subscriptions.id, receipts.subscriptionId),
      ),
    )
    .innerJoin(
      entities,
      and(eq(entities.organizationId, receipts.organizationId), eq(entities.id, receipts.entityId)),
    )
    .where(
      and(
        eq(receipts.organizationId, ctx.organizationId),
        countedReceiptsWhere(ctx, from, current.to),
        filter,
      ),
    )
    .groupBy(receipts.entityId, entities.name, receipts.currency)
  return rows.map((r) => ({ ...r, currency: r.currency as Currency }))
}

/** One month's figure from the rows: naira summed exactly, per currency NGN first then A–Z. */
export function monthFigureOf(
  rows: readonly CollectedRow[],
  which: 'current' | 'previous',
): MonthFigure {
  const perCurrency = new Map<Currency, { amount: Decimal; count: number }>()
  let ngn = new Decimal(0)
  let held = new Decimal(0)
  let count = 0
  for (const r of rows) {
    const s = r[which]
    if (s.count === 0) continue
    const c = perCurrency.get(r.currency) ?? { amount: new Decimal(0), count: 0 }
    perCurrency.set(r.currency, { amount: c.amount.plus(s.amount), count: c.count + s.count })
    ngn = ngn.plus(s.ngn)
    held = held.plus(s.held)
    count += s.count
  }
  return {
    amountNgn: toMoneyString(ngn),
    count,
    heldNgn: toMoneyString(held),
    byCurrency: [...perCurrency]
      .map(([currency, c]) => ({ currency, amount: toMoneyString(c.amount), count: c.count }))
      .sort(nairaFirst),
  }
}
