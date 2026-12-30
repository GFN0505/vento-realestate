import {
  type Currency,
  currency as currencySchema,
  moneyText,
  UNMATCHED_REASON_LABELS,
  type UnmatchedReason,
} from '@vento/shared'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { unmatchedMoney } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { post } from '@/modules/ledger/seam'
import type { Facts } from './classify'

// Unmatched money in (Finance slice 12 plan §2 rules 5–9, decision 0089): money Paystack took that
// Vento can't place for certain is kept here with its reason, the payer and narration Paystack
// sent (for matching; the NDPA scrub removes them), and the buyer or sale when known. Written in
// settle.ts's transaction once its transaction row exists; posted Dr gateway / Cr suspense on the
// first open day (ledger/sources/unmatched-money.ts). Nothing before the books start: the
// catch-up posts it then. Money in another currency posts nothing (empty).

export const UNMATCHED_TARGET = 'unmatched_money'

const isCurrency = (c: string): c is Currency => currencySchema.safeParse(c).success

/** "₦250,000.00", or "GHS 1,000.00" for a currency Vento doesn't keep (Paystack takes several). */
export const amountWords = (amount: string, currency: string) =>
  isCurrency(currency) ? moneyText(amount, currency) : `${currency} ${amount}`

export type UnmatchedCtx = { organizationId: string; entityId: string; transactionId: string }

export type Placed = { contactId: string | null; subscriptionId: string | null }

export async function writeUnmatched(
  tx: DbOrTx,
  ctx: UnmatchedCtx,
  reason: UnmatchedReason,
  t: Facts,
  placed: Placed,
): Promise<string> {
  const [made] = await tx
    .insert(unmatchedMoney)
    .values({
      organizationId: ctx.organizationId,
      entityId: ctx.entityId,
      paystackTransactionId: ctx.transactionId,
      amount: t.amount,
      currency: t.currency,
      receivedOn: t.receivedOn,
      reason,
      contactId: placed.contactId,
      subscriptionId: placed.subscriptionId,
      payer: t.payer,
      narration: t.narration,
    })
    .returning({ id: unmatchedMoney.id })
  if (!made) throw new Error('unmatched money insert returned nothing')
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.unmatched.queued',
    actor: SYSTEM_ACTOR,
    target: { type: UNMATCHED_TARGET, id: made.id, label: amountWords(t.amount, t.currency) },
    after: { reason: UNMATCHED_REASON_LABELS[reason], receivedOn: t.receivedOn },
    // Ids and amounts only: never the payer, the narration or an account number.
    metadata: {
      entityId: ctx.entityId,
      paystackTransactionId: ctx.transactionId,
      reason,
      amount: t.amount,
      currency: t.currency,
      contactId: placed.contactId,
      subscriptionId: placed.subscriptionId,
      channel: t.channel,
    },
  })
  await post(
    tx,
    { organizationId: ctx.organizationId, ...SYSTEM_ACTOR },
    { source: 'unmatched_money', id: made.id, event: 'received' },
  )
  return made.id
}
