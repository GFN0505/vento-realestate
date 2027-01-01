// The ledger seam (Finance slice 2 plan §4): the only file other modules may import from
// `modules/ledger` (src/test/module-boundaries.test.ts). `post` runs inside the caller's
// transaction and returns before writing anything while the company's books haven't started.

// Finance slice 8 PR 2: a bill's approval re-checks its accounts as a journal's does.
export { unusableAccount } from './accounts-usable'
// Finance slice 11 (decision 0061): a Paystack gateway's own ledger account once the chart exists.
export { addBankChildren } from './bank-children'
export {
  assertOpen,
  type Books,
  booksClosedError,
  booksStartOn,
  closedFor,
  firstOpenDay,
  holdBooks,
  isBooksClosed,
  openingsWaiting,
  readBooks,
  sourceClosedError,
} from './books'
export { unfinishedCatchUps } from './catch-up/resume'
export {
  type CatchUpOptions,
  type CatchUpRun,
  runCatchUp,
  startCatchUp,
} from './catch-up/run'
export { ensureLedgerReady, type LedgerActor } from './chart-setup'
// Finance slice 7 (decision 0077): the rate offered for a currency and day, for Record receipt.
export { citeOf, holdCitedRate, holdCitedRates, type RateCite } from './fx/hold'
export { type LiveRate, offeredRate, toRateRef } from './fx/offered'
export { postedNaming } from './links'
// Finance slice 14 (decision 0095): a clearing journal waiting on a statement line or Paystack row.
export { type LiveClearing, liveClearing } from './manual/clears'
// Finance slice 8 (plan §5): bills are kept per company, read the books' state and the company in
// the maker's scope the way the ledger's own records do.
export { type Company, companyInScope, companyInScopeForRead } from './openings/round'
export { type PostCtx, type PostResult, post } from './post'
export { type OpeningsPosted, postOpenings } from './post-openings'
// Finance slice 13 (decision 0093): where a queue row's money sits, for the match preview.
export { type QueueMoneyIn, queuedOn, queueMoneyIn } from './sources/receipt-debit'
export type { LedgerKey } from './sources/types'
// Finance slice 4 (decision 0073): bank balances and Cash for Finance's pages, the balance check's
// read (slice 14), and whether any company's books have started (owner Q1).
export {
  anyBooksStarted,
  type BankBalance,
  bankBalances,
  collectionAccountBalances,
  ledgerBalanceOn,
  readCashTile,
} from './views/balances'
// Finance slice 10: the WHT schedule export writes its CSV as the ledger's exports do (owner Q4).
export { type Cell as CsvCell, num as csvNumber, toCsvFile } from './views/exports'
export { type MovedPastEnd, movedPastEnd, NOTHING_MOVED } from './views/moved'
export { booksStatus, booksStatuses } from './views/status'
