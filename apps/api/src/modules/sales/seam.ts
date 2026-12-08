import type { DbOrTx } from '@/db/client'
import type { SeamCtx } from '@/modules/payments/seam'
import { activateReady } from './activation'

// The Sales side of the Sales–payments seam (decision 0042): the only file in modules/sales that
// modules/payments may import. Payments calls it inside every receipt, clearing and reversal
// transaction, after writing its rows, with `today` (Lagos).

/**
 * Money changed on these subscriptions: lock each (id order), read money and the buyer's KYC, and
 * move offered → active or active → completed. Never moves back (a reversal after activation
 * leaves it active; Sales warns "Deposit no longer covered").
 */
export async function onMoneyChanged(
  tx: DbOrTx,
  ctx: SeamCtx,
  subscriptionIds: readonly string[],
  today: string,
): Promise<{ activated: string[]; completed: string[] }> {
  return activateReady(tx, ctx, { subscriptionIds }, today)
}
