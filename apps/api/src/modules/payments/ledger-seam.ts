import type { DbOrTx } from '@/db/client'

// The ledger seam (decision 0043): called in the same transaction as every receipt and reversal.
// It does nothing until the general ledger ships. Each receipt row already carries what a journal
// entry needs (company, collection account, received on, amount, currency, FX rate with its
// source and date, NGN equivalent, method, subscription, buyer), and each reversal has its own
// append-only row, so the ledger brick posts every one without an entry once, keyed uniquely by
// `(source, id)` on its own table, and later calls post as they happen. Opening positions
// (slice 3) are never posted.
//
// Slice 7 (payments slice 5) adds refunds. `refund_due` moves what isn't kept from the buyer's
// money held to a refund owed (the refund row: company, sale, currency, received, kept, due, the
// sale's rate, kept and due in naira). `refund_payment` settles part of it from a collection
// account (the payment row: account, paid on, amount, its own rate, source and date, NGN); the
// difference between its naira figure and its share of the refund's `due_ngn` is the FX gain or
// loss. Both balance per company (the refund's), as every posting must.

export type LedgerSource = 'receipt' | 'receipt_reversal' | 'refund_due' | 'refund_payment'

export type LedgerPosting = {
  source: LedgerSource
  /** The receipt's, reversal row's, refund's or refund payment's id. */
  id: string
  organizationId: string
}

/** No-op until the ledger ships (decision 0043). Kept async so the call sites never change. */
export async function ledgerPost(_tx: DbOrTx, _posting: LedgerPosting): Promise<void> {}
