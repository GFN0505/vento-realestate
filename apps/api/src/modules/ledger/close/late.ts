import { Decimal, type LateDelivery } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// Late deliveries (Finance slice 6 plan §5 "Notes, not items"; decision 0063): goods received in
// the span whose `received` entry is dated after it, because the month was locked (or before the
// books) when they were recorded. A note, never an open item: they posted where they had to and
// stay there. Each row opens its entry.

export type Late = {
  count: number
  amount: string
  rows: LateDelivery[]
  /** The first and last days the late deliveries were received (null: none). */
  received: { from: string; through: string } | null
}

const MAX_ROWS = 20

/**
 * The deliveries received in `span` whose entry is dated after it, oldest first. With `byMonth`,
 * after the end of the delivery's own month instead (a reopen of several months: one received in
 * October that posted on 1 November, inside the range, still moved past its month).
 */
export async function lateDeliveries(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  span: { from: string; through: string },
  o: { byMonth?: boolean } = {},
): Promise<Late> {
  const after = o.byMonth
    ? sql`(date_trunc('month', g.received_on) + interval '1 month')::date`
    : sql`${span.through}::date + 1`
  const result = await tx.execute<{
    reference: string
    received_on: string
    posted_on: string
    entry_id: string
    amount: string
  }>(sql`
    select g.reference, g.received_on::text, e.entry_date::text as posted_on, e.id as entry_id,
      (select coalesce(sum(l.debit), 0) from journal_lines l
        where l.organization_id = e.organization_id and l.entry_id = e.id)::text as amount
    from goods_receipts g
    join posting_links pl on pl.organization_id = g.organization_id and pl.source_type = 'grn'
      and pl.source_id = g.id and pl.event = 'received' and pl.outcome = 'posted'
    join journal_entries e on e.organization_id = pl.organization_id and e.id = pl.entry_id
    where g.organization_id = ${organizationId} and g.entity_id = ${entityId}
      and g.received_on between ${span.from} and ${span.through}
      and e.entry_date >= ${after}
    order by g.received_on, g.reference`)
  const all = result.rows
  const amount = all.reduce((t, r) => t.plus(r.amount), new Decimal(0))
  const first = all[0]?.received_on
  const last = all.at(-1)?.received_on
  return {
    count: all.length,
    received: first && last ? { from: first, through: last } : null,
    amount: amount.toFixed(2),
    rows: all.slice(0, MAX_ROWS).map((r) => ({
      reference: r.reference,
      receivedOn: r.received_on,
      postedOn: r.posted_on,
      entryId: r.entry_id,
      amount: new Decimal(r.amount).toFixed(2),
    })),
  }
}
