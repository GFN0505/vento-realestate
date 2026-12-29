import { Decimal, toMoneyString } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { BILL_TARGET, BILL_VOID_ACTION } from './approvals-keys'

// The bills seam (Finance slice 8 plan §5 "isBilled"): the only file other modules may import from
// `modules/finance/bills` (src/test/module-boundaries.test.ts). Reads only; `voidWaitingFor` also locks.

/**
 * Whether a bill that isn't void takes any line of the delivery: Projects refuses to reverse it
 * (`goods_billed`). 0108's `goods_receipts_not_billed` backs this up.
 */
export async function receiptBilledOn(
  tx: DbOrTx,
  organizationId: string,
  receiptId: string,
): Promise<string | null> {
  const result = await tx.execute<{ number: string }>(sql`
    select v.number from vendor_bill_receipt_lines t
    join vendor_bills v on v.organization_id = t.organization_id and v.id = t.bill_id
    where t.organization_id = ${organizationId} and t.goods_receipt_id = ${receiptId}
      and v.status::text <> 'void'
    order by v.number
    limit 1
  `)
  return result.rows[0]?.number ?? null
}

export type PoBilled = {
  amount: string
  lines: { purchaseOrderLineId: string; quantity: string }[]
}

/**
 * The PO page's *Billed* (Finance slice 8 plan §5): what approved bills (approved, part paid or
 * paid; never draft, waiting or void) took from each PO line, and their PO lines' amount before
 * VAT. Totals only, so Projects view is enough. Lines no approved bill took are left out.
 */
export async function billedOnPo(
  tx: DbOrTx,
  organizationId: string,
  purchaseOrderId: string,
): Promise<PoBilled> {
  const result = await tx.execute<{ po_line_id: string; quantity: string; amount: string }>(sql`
    select l.purchase_order_line_id as po_line_id, sum(l.quantity)::text as quantity,
      sum(l.amount)::text as amount
    from vendor_bill_lines l
    join vendor_bills b on b.organization_id = l.organization_id and b.id = l.bill_id
    where l.organization_id = ${organizationId} and b.purchase_order_id = ${purchaseOrderId}
      and l.kind = 'po' and b.status::text in ('approved', 'part_paid', 'paid')
    group by l.purchase_order_line_id
    order by l.purchase_order_line_id
  `)
  return {
    amount: toMoneyString(result.rows.reduce((t, r) => t.plus(r.amount), new Decimal(0))),
    lines: result.rows.map((r) => ({ purchaseOrderLineId: r.po_line_id, quantity: r.quantity })),
  }
}

/**
 * Slice 9's payment seam (decision 0082): the pending void request of an approved bill, if any.
 * A payment must refuse while one waits (`billVoidPendingMessage`), taking the organization lock
 * and this request FOR UPDATE before the bill, as bills.void does.
 */
export async function voidWaitingFor(
  tx: DbOrTx,
  organizationId: string,
  billId: string,
): Promise<string | null> {
  const result = await tx.execute<{ id: string }>(sql`
    select q.id from approval_requests q
    where q.organization_id = ${organizationId} and q.action_key = ${BILL_VOID_ACTION}
      and q.subject_type = ${BILL_TARGET} and q.subject_id = ${billId} and q.status = 'pending'
    for update
  `)
  return result.rows[0]?.id ?? null
}
