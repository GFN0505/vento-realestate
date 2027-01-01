import {
  type AllocatableRow,
  amountToSend,
  type LetterOfOfferSnapshot,
  paymentReference,
  paymentReferenceLine,
} from '@vento/shared'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts } from '@/db/schema'
import { bankNumber, bankOnly } from '@/lib/collection-accounts'
import { type FeatureCheck, printableVirtualAccount } from '@/modules/finance/paystack/seam'
import { schedulesOf } from './money-read'
import { allocatable } from './receipt-parts'
import type { SeamCtx } from './schedules'

// Payment instructions on the letter of offer (payments plan §2): the company's live collection
// accounts in the plan's currency that are shown on letters, oldest first (the first leads the
// letter), and the narration. With none, every letter says "Payment details will follow from our
// finance team." Bank accounts only: a gateway (Paystack's balance) is never printed (0061).
// Finance slice 11 (decision 0088): given the buyer, their own Paystack virtual account, `kind:
// 'virtual'`, while it can receive money (printable.ts). A brand-new buyer's first letter has none
// yet (plan §13 Q3). Three ways to get paid (B1, decision 0091): the bank accounts lead and the
// buyer's own account follows them; the narration is the payment reference ("SUB0142G"), and the
// amount to send is the same figure the statement matcher calls Exact (`amountToSend`).

export type PaymentInstructions = LetterOfOfferSnapshot['paymentInstructions']

/** The sale's numbers and, when there's a schedule to read, what it owes on `day`. */
type Sale = {
  entityId: string
  currency: string
  /** The sale number: 142 (printed "SUB0142G"). */
  number: number
  contactId?: string
  /** Given with `day`, the amount to send is read from the sale's schedule. */
  id?: string
}

/**
 * The company's bank accounts buyers are shown in `currency` (live, shown on letters, oldest
 * first): what the pay page and reminders need without a payment reference.
 */
export async function shownBankAccounts(
  tx: DbOrTx,
  organizationId: string,
  sub: { entityId: string; currency: string },
) {
  const rows = await tx
    .select({
      bankName: collectionAccounts.bankName,
      accountName: collectionAccounts.accountName,
      accountNumber: collectionAccounts.accountNumber,
    })
    .from(collectionAccounts)
    .where(
      and(
        eq(collectionAccounts.organizationId, organizationId),
        eq(collectionAccounts.entityId, sub.entityId),
        eq(collectionAccounts.currency, sub.currency),
        bankOnly(),
        eq(collectionAccounts.showOnLetters, true),
        isNull(collectionAccounts.archivedAt),
      ),
    )
    .orderBy(asc(collectionAccounts.createdAt), asc(collectionAccounts.id))
  return rows.map((a) => ({ ...a, accountNumber: bankNumber(a) }))
}

export async function paymentInstructions(
  tx: DbOrTx,
  // A request's context carries its availability (`features`); a job's doesn't (read fresh).
  ctx: Pick<SeamCtx, 'organizationId'> & { features?: FeatureCheck },
  sub: Sale,
  o: { liveKeys?: boolean; day?: string; rows?: readonly AllocatableRow[] } = {},
): Promise<PaymentInstructions> {
  const banks = await shownBankAccounts(tx, ctx.organizationId, sub)
  const own = sub.contactId
    ? await printableVirtualAccount(
        tx,
        ctx.organizationId,
        { entityId: sub.entityId, contactId: sub.contactId, currency: sub.currency },
        {
          ...(o.liveKeys !== undefined && { liveKeys: o.liveKeys }),
          ...(ctx.features && { features: ctx.features }),
        },
      )
    : null
  const accounts = own ? [...banks, { ...own, kind: 'virtual' as const }] : banks
  const reference = paymentReference(sub.number)
  const toSend = o.day ? await owedOn(tx, ctx.organizationId, sub, o.day, o.rows) : null
  return {
    accounts,
    narration: paymentReferenceLine(reference),
    missing: accounts.length === 0,
    reference,
    ...(toSend && { amountToSend: toSend }),
  }
}

async function owedOn(
  tx: DbOrTx,
  organizationId: string,
  sub: Sale,
  day: string,
  rows?: readonly AllocatableRow[],
): Promise<string | null> {
  if (rows) return amountToSend(rows, day)
  if (!sub.id) return null
  const lines = (await schedulesOf(tx, organizationId, [sub.id], day)).get(sub.id) ?? []
  return amountToSend(allocatable(lines), day)
}
