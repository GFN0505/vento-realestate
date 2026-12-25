// The ledger seam (Finance slice 2 plan §4): the only file other modules may import from
// `modules/ledger` (src/test/module-boundaries.test.ts). `post` runs inside the caller's
// transaction and returns before writing anything while the company's books haven't started.

export {
  assertOpen,
  booksStartOn,
  holdBooks,
  isBooksClosed,
  openingsWaiting,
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
export { postedNaming } from './links'
export { type PostCtx, type PostResult, post } from './post'
export { type OpeningsPosted, postOpenings } from './post-openings'
export type { LedgerKey } from './sources/types'
