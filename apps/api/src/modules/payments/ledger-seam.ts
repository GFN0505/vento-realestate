import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { receiptReversals } from '@/db/schema'
import { type LedgerKey, type PostResult, post } from '@/modules/ledger/seam'

// Payments' side of the ledger (decision 0043, Finance slice 2 plan §4): called in the same
// transaction as every receipt, reversal, refund due and refund payment, after its rows are
// written, so a failed posting rolls the money back with it. It names what happened and hands
// over to the ledger seam with the posting key; the ledger reads the rows, which already carry
// what an entry needs (company, account, dates, amounts, currency, rate with source and date, NGN,
// sale, buyer). Nothing posts while the company's books haven't started (decision 0057): the
// ledger returns `not_started` and writes nothing. Opening positions post from the import
// (slice 2 PR 3).

export type LedgerSource = 'receipt' | 'receipt_reversal' | 'refund_due' | 'refund_payment'

export type LedgerPosting = {
  source: LedgerSource
  /** The receipt's, reversal row's, refund's or refund payment's id. */
  id: string
  organizationId: string
  /** Who did it (the recorder, or the approver running the request as its maker). */
  actor: { userId: string | null; name: string }
}

/** A reversal posts under its receipt's key, event `reversed`. */
async function keyOf(tx: DbOrTx, p: LedgerPosting): Promise<LedgerKey> {
  if (p.source === 'receipt') return { source: 'receipt', id: p.id, event: 'recorded' }
  if (p.source === 'refund_due') return { source: 'refund', id: p.id, event: 'due' }
  if (p.source === 'refund_payment') return { source: 'refund_payment', id: p.id, event: 'paid' }
  const [rev] = await tx
    .select({ receiptId: receiptReversals.receiptId })
    .from(receiptReversals)
    .where(
      and(eq(receiptReversals.organizationId, p.organizationId), eq(receiptReversals.id, p.id)),
    )
  if (!rev) throw new Error('ledgerPost: no such reversal')
  return { source: 'receipt', id: rev.receiptId, event: 'reversed' }
}

export async function ledgerPost(tx: DbOrTx, p: LedgerPosting): Promise<PostResult> {
  const key = await keyOf(tx, p)
  return post(tx, { organizationId: p.organizationId, ...p.actor }, key)
}
