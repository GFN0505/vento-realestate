import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'

// The seam Finance fills (plan §2 *Goods received*, J-FIN-06): once vendor bills are matched to
// goods received, a billed delivery can't be reversed until its bill is. No bills exist yet, so
// nothing is billed; reverseGoods already refuses with `goods_billed` when this says so.

/** Whether Finance has billed this delivery. Always false until vendor bills exist. */
export async function isBilled(
  _db: DbOrTx,
  _ctx: Pick<ServiceContext, 'organizationId'>,
  _receiptId: string,
): Promise<boolean> {
  return false
}
