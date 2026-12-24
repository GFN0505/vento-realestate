import { ORPCError } from '@orpc/server'
import { and, eq } from 'drizzle-orm'
import { StaleError } from '@/approvals/errors'
import type { DbOrTx } from '@/db/client'
import { receiptReversals } from '@/db/schema'
import {
  assertOpen,
  isBooksClosed,
  type LedgerKey,
  type PostResult,
  post,
  sourceClosedError,
} from '@/modules/ledger/seam'

// Payments' side of the ledger (decision 0043, Finance slice 2 plan §4): called in the same
// transaction as every receipt, reversal, refund due and refund payment, after its rows are
// written, so a failed posting rolls the money back with it. It names what happened and hands
// over to the ledger seam with the posting key; the ledger reads the rows, which already carry
// what an entry needs (company, account, dates, amounts, currency, rate with source and date, NGN,
// sale, buyer). Nothing posts while the company's books haven't started (decision 0057): the
// ledger returns `not_started` and writes nothing. Opening positions post in bulk from the import
// and its Undo (opening-positions.ts, through the ledger seam's postOpenings).
//
// Open dates (decisions 0057 and 0063; plan §10, PR 3): each call site asks `assertOpen` (or
// `booksOpenOrStale` inside an approval's execute) before it locks the sale or the refund, which
// also takes the company's posting lock first. 0091's triggers refuse the same dates at insert;
// `closedOr` turns that refusal into the same words.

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

/** A closed date as the person sees it: the CONFLICT, or in an approval's execute a StaleError
 * with the same words (the request expires with them). */
function staleOr(error: ORPCError<string, unknown>, inApproval: boolean): Error {
  return inApproval ? new StaleError(error.message, { note: error.message }) : error
}

/**
 * assertOpen for a source that may run as an approval's last step (a receipt reversal, an
 * ending's refund due): books closed on `on` becomes StaleError there (plan §10).
 */
export async function booksOpenOrStale(
  tx: DbOrTx,
  input: { organizationId: string; entityId: string; on: string },
  inApproval: boolean,
): Promise<void> {
  try {
    await assertOpen(tx, input)
  } catch (error) {
    if (error instanceof ORPCError && isBooksClosed(error)) throw staleOr(error, inApproval)
    throw error
  }
}

/** 0091's source guard as the same refusal, or the error unchanged. */
export function closedOr(error: unknown, inApproval = false): unknown {
  const closed = sourceClosedError(error)
  return closed ? staleOr(closed, inApproval) : error
}
