import { type SQL, sql } from 'drizzle-orm'

// What arrived on PO lines (plan §2 *Goods received*, *Costs*), as SQL fragments the reads share
// so "accepted" means one thing everywhere: Σ accepted on receipts not reversed. Rejected
// quantities never count. `line` and `po` are table aliases in the caller's query (fixed words in
// this module's callers, never input), so sql.raw is safe here.

const acceptedText = (line: string) => `(select coalesce(sum(gl.quantity_accepted), 0)
    from goods_receipt_lines gl
    join goods_receipts gr on gr.organization_id = gl.organization_id and gr.id = gl.receipt_id
    where gl.organization_id = ${line}.organization_id
      and gl.purchase_order_line_id = ${line}.id and gr.reversed_at is null)`

/** Σ accepted, not reversed, on the PO line aliased `line`; 0 when nothing arrived. */
export function acceptedOnSql(line: string): SQL<string> {
  return sql.raw(acceptedText(line)) as SQL<string>
}

/**
 * What a PO line takes off its BoQ item (plan §2 *Quantity left*): its quantity while the PO is
 * approved, partly received or received; what was accepted once it's closed; nothing otherwise.
 */
export function orderedOnSql(line: string, po: string): SQL<string> {
  return sql.raw(`(case when ${po}.status in ('approved', 'partially_received', 'received')
      then ${line}.quantity
    when ${po}.status = 'closed' then ${acceptedText(line)}
    else 0 end)`) as SQL<string>
}
