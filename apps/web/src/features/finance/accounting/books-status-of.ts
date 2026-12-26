import type { BooksRow, BooksStatus } from '@vento/shared'

/**
 * A company's books as Books settings lists them, in the ledger views' terms: what the notice
 * says before any figures are read (no account picked yet, or the figures still loading).
 */
export function booksStatusOf(row: BooksRow): BooksStatus {
  const c = row.catchUp
  const state =
    row.state !== 'started'
      ? row.state
      : c?.stopped
        ? 'stopped'
        : c && !c.finished
          ? 'posting'
          : 'ready'
  return {
    entityId: row.entityId,
    companyName: row.companyName,
    state,
    ledgerStartOn: row.ledgerStartOn,
    catchUp: c,
    lockedThrough: row.lockedThrough,
  }
}
