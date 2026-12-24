import { Decimal, moneyText, type RefundQuoteView, toMoneyString } from '@vento/shared'
import { StaleError } from '@/approvals/errors'
import type { DbOrTx } from '@/db/client'
import { refunds } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { booksOpenOrStale, closedOr, ledgerPost } from '../ledger-seam'
import type { SeamCtx } from '../schedules'

// The refund due (Sales slice 7 plan §5): recorded inside Sales' ending transaction, after the
// sale reads cancelled or defaulted, from the quote frozen when the ending was asked (decision
// 0051). The guard checks received against the sale's counted receipts at that moment, so money
// that moved while the request waited can never be refunded at the old figure: the ending fails
// as stale and is asked again. Kept and due are also stored in naira at the sale's own fixed rate
// (owner to confirm; one place to change). The ending's day must be open in the company's books
// (decision 0057): closed, it is StaleError inside an approval and CONFLICT when run at once.

export type RefundDueSale = {
  id: string
  /** "SUB-0098". */
  number: string
  entityId: string
  projectId: string
  currency: string
  /** The sale's own fixed rate; null for NGN. */
  fxRate: string | null
}

/** At the sale's fixed rate, half up to the kobo (NGN as is). */
function atSaleRate(amount: string, sale: RefundDueSale): string {
  return sale.fxRate ? toMoneyString(new Decimal(amount).times(sale.fxRate)) : amount
}

export async function recordRefundDue(
  tx: DbOrTx,
  ctx: SeamCtx,
  sale: RefundDueSale,
  quote: RefundQuoteView,
  /** The ending it belongs to (0084: every refund names one, on the same sale). */
  ending: { id: string; endedOn: string; inApproval: boolean },
): Promise<{ refundId: string }> {
  if (new Decimal(quote.received).lte(0)) {
    throw new Error('recordRefundDue: an ending with nothing received has no refund')
  }
  const endingId = ending.id
  await booksOpenOrStale(
    tx,
    { organizationId: ctx.organizationId, entityId: sale.entityId, on: ending.endedOn },
    ending.inApproval,
  )
  let made: { id: string } | undefined
  try {
    ;[made] = await tx
      .insert(refunds)
      .values({
        organizationId: ctx.organizationId,
        entityId: sale.entityId,
        subscriptionId: sale.id,
        endingId,
        currency: sale.currency,
        received: quote.received,
        receivedNgn: quote.receivedNgn,
        termsPercent: quote.termsPercent,
        termsClause: quote.clause,
        kept: quote.kept,
        due: quote.due,
        fxRate: sale.fxRate,
        keptNgn: atSaleRate(quote.kept, sale),
        dueNgn: atSaleRate(quote.due, sale),
        changeReason: quote.changeReason,
      })
      .returning({ id: refunds.id })
  } catch (error) {
    if (isGuardViolation(error, 'refunds_flow')) {
      const words = 'A payment landed after this was asked. Ask again.'
      throw new StaleError(words, { note: words })
    }
    throw closedOr(error, ending.inApproval)
  }
  if (!made) throw new Error('refund insert returned nothing')
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.refund.due_recorded',
    actor: ctx.actor,
    target: { type: 'subscription', id: sale.id, label: sale.number },
    after: {
      received: moneyText(quote.received, quote.currency),
      kept: moneyText(quote.kept, quote.currency),
      due: moneyText(quote.due, quote.currency),
      terms: quote.clause ? `${quote.termsPercent}% · ${quote.clause}` : `${quote.termsPercent}%`,
      changed: quote.changeReason !== null,
    },
    metadata: {
      refundId: made.id,
      subscriptionId: sale.id,
      entityId: sale.entityId,
      projectId: sale.projectId,
      endingId,
      currency: sale.currency,
      received: quote.received,
      receivedNgn: quote.receivedNgn,
      kept: quote.kept,
      due: quote.due,
    },
  })
  await ledgerPost(tx, {
    source: 'refund_due',
    id: made.id,
    organizationId: ctx.organizationId,
    actor: ctx.actor,
  })
  return { refundId: made.id }
}
