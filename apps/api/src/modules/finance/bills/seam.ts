import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// The bills seam (Finance slice 8 plan §5 "isBilled"): the only file other modules may import from
// `modules/finance/bills` (src/test/module-boundaries.test.ts). Reads only.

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
