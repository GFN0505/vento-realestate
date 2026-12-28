import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { receiptBilledOn } from '@/modules/finance/bills/seam'

// The seam Finance fills (plan §2 *Goods received*, J-FIN-06; Finance slice 8 plan §5): a delivery
// a bill takes (draft, waiting or approved) can't be reversed until that bill is voided.
// reverseGoods refuses with `goods_billed`; 0108's goods_receipts_not_billed backs it up.

/** The number of a bill that isn't void and takes this delivery, or null. */
export async function billedOn(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  receiptId: string,
): Promise<string | null> {
  return receiptBilledOn(db, ctx.organizationId, receiptId)
}
