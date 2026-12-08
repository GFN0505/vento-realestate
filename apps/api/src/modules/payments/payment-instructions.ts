import type { LetterOfOfferSnapshot } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import type { SeamCtx } from './schedules'

// Payment instructions on the letter of offer (payments plan §2): the company's live collection
// accounts in the plan's currency, oldest first, and the narration. Collection accounts arrive in
// payments PR 4; until then every letter says "Payment details will follow from our finance team."

export type PaymentInstructions = LetterOfOfferSnapshot['paymentInstructions']

export async function paymentInstructions(
  _tx: DbOrTx,
  _ctx: Pick<SeamCtx, 'organizationId'>,
  sub: { entityId: string; currency: string; number: string },
): Promise<PaymentInstructions> {
  return { accounts: [], narration: `Use ${sub.number} as the narration.`, missing: true }
}
