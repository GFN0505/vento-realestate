import {
  Decimal,
  moneyText,
  type RefundKind,
  type RefundQuoteView,
  refundQuote,
  type SubscriptionMoney,
} from '@vento/shared'
import { and, eq, ne, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { projectLetterTerms, receipts } from '@/db/schema'
import { badRequest } from '@/lib/errors'
import { subscriptionMoney } from '../money-read'

// The refund quote (Sales slice 7 plan §5, decision 0051): what an ending would keep and owe back,
// from the project's refund terms for how the sale ends. Received is the money read's (every
// counted receipt: charges, the opening position and credit included); in naira it is each
// receipt's own naira figure, never re-converted. Sales shows it on the end sheet and freezes it
// into the approval request; `recordRefundDue` writes it as it was approved.

export type RefundSale = {
  id: string
  organizationId: string
  projectId: string
  currency: string
}

export type KeptOverride = { amount: string; reason: string }

export type RefundTermsRow = { percent: string; clause: string | null }

/** The project's terms for how the sale ends; 0% with no clause when none are saved. */
export async function refundTermsFor(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
  kind: RefundKind,
): Promise<RefundTermsRow> {
  const [row] = await db
    .select({
      percent:
        kind === 'cancelled'
          ? projectLetterTerms.cancelKeepPercent
          : projectLetterTerms.defaultKeepPercent,
      clause:
        kind === 'cancelled' ? projectLetterTerms.cancelClause : projectLetterTerms.defaultClause,
    })
    .from(projectLetterTerms)
    .where(
      and(
        eq(projectLetterTerms.organizationId, organizationId),
        eq(projectLetterTerms.projectId, projectId),
      ),
    )
  return row ?? { percent: '0.00', clause: null }
}

/** Counted receipts in naira, each at its own rate. */
export async function receivedNgnOf(
  db: DbOrTx,
  organizationId: string,
  subscriptionId: string,
): Promise<string> {
  const [row] = await db
    .select({ ngn: sql<string>`coalesce(sum(${receipts.amountNgn}), 0)::text` })
    .from(receipts)
    .where(
      and(
        eq(receipts.organizationId, organizationId),
        eq(receipts.subscriptionId, subscriptionId),
        ne(receipts.status, 'reversed'),
      ),
    )
  return new Decimal(row?.ngn ?? '0').toFixed(2)
}

/**
 * The quote for ending this sale as `kind`, or null when nothing was received (an ending with
 * nothing received has no refund). BAD_REQUEST `kept_over_received` when a changed deduction is
 * more than was received.
 */
export async function refundQuoteFor(
  db: DbOrTx,
  sale: RefundSale,
  kind: RefundKind,
  keptOverride: KeptOverride | null,
  today: string,
  money?: SubscriptionMoney,
): Promise<RefundQuoteView | null> {
  const read =
    money ?? (await subscriptionMoney(db, sale.organizationId, [sale], today)).get(sale.id)
  if (!read) throw new Error('refundQuoteFor: the sale has no money read')
  if (new Decimal(read.received).lte(0)) return null
  if (keptOverride && new Decimal(keptOverride.amount).gt(read.received)) {
    throw badRequest(
      'kept_over_received',
      `You can keep at most ${moneyText(read.received, read.currency)}, everything received.`,
    )
  }
  const [terms, receivedNgn] = await Promise.all([
    refundTermsFor(db, sale.organizationId, sale.projectId, kind),
    receivedNgnOf(db, sale.organizationId, sale.id),
  ])
  const quote = refundQuote({
    received: read.received,
    termsPercent: terms.percent,
    clause: terms.clause,
    keptOverride,
  })
  return { ...quote, currency: read.currency, receivedNgn }
}
