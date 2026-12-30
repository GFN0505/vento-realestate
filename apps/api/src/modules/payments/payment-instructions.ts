import type { LetterOfOfferSnapshot } from '@vento/shared'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts } from '@/db/schema'
import { bankNumber, bankOnly } from '@/lib/collection-accounts'
import type { SeamCtx } from './schedules'

// Payment instructions on the letter of offer (payments plan §2): the company's live collection
// accounts in the plan's currency that are shown on letters, oldest first (the first leads the
// letter), and the narration. With none, every letter says "Payment details will follow from our
// finance team." Bank accounts only: a gateway (Paystack's balance) is never printed (0061).

export type PaymentInstructions = LetterOfOfferSnapshot['paymentInstructions']

export async function paymentInstructions(
  tx: DbOrTx,
  ctx: Pick<SeamCtx, 'organizationId'>,
  sub: { entityId: string; currency: string; number: string },
): Promise<PaymentInstructions> {
  const rows = await tx
    .select({
      bankName: collectionAccounts.bankName,
      accountName: collectionAccounts.accountName,
      accountNumber: collectionAccounts.accountNumber,
    })
    .from(collectionAccounts)
    .where(
      and(
        eq(collectionAccounts.organizationId, ctx.organizationId),
        eq(collectionAccounts.entityId, sub.entityId),
        eq(collectionAccounts.currency, sub.currency),
        bankOnly(),
        eq(collectionAccounts.showOnLetters, true),
        isNull(collectionAccounts.archivedAt),
      ),
    )
    .orderBy(asc(collectionAccounts.createdAt), asc(collectionAccounts.id))
  const accounts = rows.map((a) => ({ ...a, accountNumber: bankNumber(a) }))
  return {
    accounts,
    narration: `Use ${sub.number} as the narration.`,
    missing: accounts.length === 0,
  }
}
