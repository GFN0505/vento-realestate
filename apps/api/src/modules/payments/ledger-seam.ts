import type { DbOrTx } from '@/db/client'

// The ledger seam (decision 0043): called in the same transaction as every receipt and reversal.
// It does nothing until the general ledger ships. Each receipt row already carries what a journal
// entry needs (company, collection account, received on, amount, currency, FX rate with its
// source and date, NGN equivalent, method, subscription, buyer), and each reversal has its own
// append-only row, so the ledger brick posts every one without an entry once, keyed uniquely by
// `(source, id)` on its own table, and later calls post as they happen. Opening positions
// (slice 3) are never posted.

export type LedgerSource = 'receipt' | 'receipt_reversal'

export type LedgerPosting = {
  source: LedgerSource
  /** The receipt's id, or the reversal row's id. */
  id: string
  organizationId: string
}

/** No-op until the ledger ships (decision 0043). Kept async so the call sites never change. */
export async function ledgerPost(_tx: DbOrTx, _posting: LedgerPosting): Promise<void> {}
