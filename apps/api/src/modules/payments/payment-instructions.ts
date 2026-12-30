import type { LetterOfOfferSnapshot } from '@vento/shared'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts } from '@/db/schema'
import { bankNumber, bankOnly } from '@/lib/collection-accounts'
import { type FeatureCheck, printableVirtualAccount } from '@/modules/finance/paystack/seam'
import type { SeamCtx } from './schedules'

// Payment instructions on the letter of offer (payments plan §2): the company's live collection
// accounts in the plan's currency that are shown on letters, oldest first (the first leads the
// letter), and the narration. With none, every letter says "Payment details will follow from our
// finance team." Bank accounts only: a gateway (Paystack's balance) is never printed (0061).
// Finance slice 11 (decision 0088): given the buyer, their own Paystack virtual account leads,
// `kind: 'virtual'`, while it can receive money (printable.ts); the bank accounts follow. A
// brand-new buyer's first letter has none yet (plan §13 Q3), so it shows the bank accounts.

export type PaymentInstructions = LetterOfOfferSnapshot['paymentInstructions']

export async function paymentInstructions(
  tx: DbOrTx,
  // A request's context carries its availability (`features`); a job's doesn't (read fresh).
  ctx: Pick<SeamCtx, 'organizationId'> & { features?: FeatureCheck },
  sub: { entityId: string; currency: string; number: string; contactId?: string },
  o: { liveKeys?: boolean } = {},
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
  const banks = rows.map((a) => ({ ...a, accountNumber: bankNumber(a) }))
  const own = sub.contactId
    ? await printableVirtualAccount(
        tx,
        ctx.organizationId,
        { entityId: sub.entityId, contactId: sub.contactId, currency: sub.currency },
        { ...o, ...(ctx.features && { features: ctx.features }) },
      )
    : null
  const accounts = own ? [{ ...own, kind: 'virtual' as const }, ...banks] : banks
  return {
    accounts,
    narration: `Use ${sub.number} as the narration.`,
    missing: accounts.length === 0,
  }
}
