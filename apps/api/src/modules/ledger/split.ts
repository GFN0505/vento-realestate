import { Decimal, type FxRateSource, toMoneyString } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { LineFx } from './lines'

// The split, one rule everywhere (Finance slice 2 plan §2): per receipt, from its allocations as
// first written (`moved_from_allocation_id is null`, so a later reschedule never changes it), the
// part on charge rows is *buyer charges held* (2210) and the rest, credit beyond the balance
// included, *buyer money held* (2200). The receipt's posting, its covered reversal, the opening
// position and the refund's debit all use it, so 2200 and 2210 clear to exactly zero per sale
// when it ends. Each part's naira is its own amount at the receipt's rate, rounded once; the kobo
// that can leave against `amount_ngn` goes to rounding on the entry (lines.ts).

export type ReceiptSplit = {
  id: string
  amount: string
  amountNgn: string
  currency: string
  fx: LineFx | null
  /** In the receipt's currency. */
  held: string
  charges: string
}

type Row = {
  id: string
  amount: string
  amount_ngn: string
  currency: string
  fx_rate: string | null
  fx_rate_source: FxRateSource | null
  fx_rate_date: string | null
  charges: string
}

/** Pure: a receipt's two parts. Charges never exceed the receipt (allocations can't). */
export function splitOf(row: Row): ReceiptSplit {
  const amount = new Decimal(row.amount)
  const charges = Decimal.min(new Decimal(row.charges), amount)
  const fx =
    row.fx_rate && row.fx_rate_source && row.fx_rate_date
      ? { rate: row.fx_rate, source: row.fx_rate_source, date: row.fx_rate_date }
      : null
  return {
    id: row.id,
    amount: row.amount,
    amountNgn: row.amount_ngn,
    currency: row.currency,
    fx,
    held: toMoneyString(amount.minus(charges)),
    charges: toMoneyString(charges),
  }
}

async function read(tx: DbOrTx, organizationId: string, where: SQL): Promise<ReceiptSplit[]> {
  const result = await tx.execute<Row>(sql`
    select r.id, r.amount, r.amount_ngn, r.currency, r.fx_rate, r.fx_rate_source,
      r.fx_rate_date::text as fx_rate_date,
      coalesce((select sum(a.amount) from receipt_allocations a
        join schedule_rows sr on sr.organization_id = a.organization_id and sr.id = a.schedule_row_id
        where a.organization_id = r.organization_id and a.receipt_id = r.id
          and a.moved_from_allocation_id is null and sr.kind = 'charge'), 0)::text as charges
    from receipts r
    where r.organization_id = ${organizationId} and ${where}
    order by r.received_on, r.number nulls first, r.id
  `)
  return result.rows.map(splitOf)
}

/** One receipt's split. */
export async function receiptSplit(
  tx: DbOrTx,
  organizationId: string,
  receiptId: string,
): Promise<ReceiptSplit> {
  const [split] = await read(tx, organizationId, sql`r.id = ${receiptId}`)
  if (!split) throw new Error('receiptSplit: no such receipt')
  return split
}

/** Several receipts' splits (a register import's openings), by receipt id. */
export async function receiptSplits(
  tx: DbOrTx,
  organizationId: string,
  receiptIds: readonly string[],
): Promise<Map<string, ReceiptSplit>> {
  if (receiptIds.length === 0) return new Map()
  const list = sql.join(
    receiptIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const splits = await read(tx, organizationId, sql`r.id in (${list})`)
  return new Map(splits.map((s) => [s.id, s]))
}

/** The sale's counted receipts (not reversed; openings included), as its refund counts them. */
export function countedSplits(
  tx: DbOrTx,
  organizationId: string,
  subscriptionId: string,
): Promise<ReceiptSplit[]> {
  return read(
    tx,
    organizationId,
    sql`r.subscription_id = ${subscriptionId} and r.status <> 'reversed'`,
  )
}
