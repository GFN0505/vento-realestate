// The ledger seam (Finance slice 2 plan §4): the only file other modules may import from
// `modules/ledger` (src/test/module-boundaries.test.ts). `post` runs inside the caller's
// transaction and returns before writing anything while the company's books haven't started.

export {
  assertOpen,
  booksStartOn,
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
export { type PostCtx, type PostResult, post } from './post'
export { type OpeningsPosted, postOpenings } from './post-openings'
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
