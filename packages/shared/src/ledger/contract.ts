import { forFeature } from '../common/errors'
import { paginated } from '../common/schemas'
import { booksEntityInput, booksRow, listBooksInput, updateBooksInput } from './books'
import {
  balanceOpeningsInput,
  importOpeningLinesInput,
  importOpeningLinesResult,
  openingRound,
  openingsEntityInput,
  removeOpeningLineInput,
  sendOpeningsInput,
  sendOpeningsResult,
  setOpeningLineInput,
  workedOutLines,
  workedOutLinesInput,
} from './openings'
import {
  accountRow,
  archiveAccountInput,
  chartList,
  createAccountInput,
  listChartInput,
  renameAccountInput,
  restoreAccountInput,
  switchAccountInput,
} from './schema'

// Accounting (Finance slice 2 plan §4, §6): every procedure rides `finance.ledger`, so the gate
// answers NOT_FOUND before any permission. Members limited to projects get an empty list and
// FORBIDDEN on writes (Accounting is kept per company).
const ledger = forFeature('finance.ledger')

export const chartContract = {
  /**
   * accounting.view. Sets the ledger up on first open (`setUpNow`). `entityId` outside the
   * viewer's companies is NOT_FOUND. 120 a minute.
   */
  list: ledger.input(listChartInput).output(chartList),
  /**
   * accounting.edit with every company. On in every company. CONFLICT `code_taken`, `code_range`.
   */
  create: ledger.input(createAccountInput).output(accountRow),
  /** accounting.edit with every company. CONFLICT `stale`, `bank_account`. */
  rename: ledger.input(renameAccountInput).output(accountRow),
  /**
   * accounting.edit with every company. Idempotent. CONFLICT `stale`, `role_account`,
   * `has_balance`, `bank_account`.
   */
  archive: ledger.input(archiveAccountInput).output(accountRow),
  /** accounting.edit with every company. Idempotent. CONFLICT `stale`. */
  restore: ledger.input(restoreAccountInput).output(accountRow),
  /**
   * accounting.edit in that company. Idempotent (Undo switches back). NOT_FOUND for an account
   * or company outside scope; CONFLICT `role_account`, `has_balance`, `bank_account`.
   */
  switch: ledger.input(switchAccountInput).output(accountRow),
}

// Finance slice 3 (plan §4). Defined here in PR 1 so the web (PR 4) builds against them; the
// routers that serve them land with their services (PR 2 and PR 3), which add them to
// `accountingContract` below. Until then nothing can call them.

/** Books settings, per company. */
export const booksContract = {
  /**
   * accounting.view. Companies outside scope left out; empty for a member limited to projects
   * (decision 0060).
   */
  list: ledger.input(listBooksInput).output(paginated(booksRow)),
  /**
   * accounting.view. NOT_FOUND for a company outside scope or organization; FORBIDDEN
   * `company_level_required` for a member limited to projects.
   */
  get: ledger.input(booksEntityInput).output(booksRow),
  /**
   * accounting.edit. CONFLICT `stale`, `start_frozen`, `books_started`; BAD_REQUEST
   * `start_not_month_end`, `start_not_past`; FORBIDDEN `company_level_required`.
   */
  update: ledger.input(updateBooksInput).output(booksRow),
  /** accounting.edit. CONFLICT `not_started`; a finished or running catch-up is a no-op. */
  resumeCatchUp: ledger.input(booksEntityInput).output(booksRow),
}

/** Opening balances, per company. */
export const openingsContract = {
  /** accounting.view. Creates round 1 as an empty draft on first open (books not started). */
  get: ledger.input(openingsEntityInput).output(openingRound),
  /** accounting.view. One worked-out line's detail, paged. */
  workedOutLines: ledger.input(workedOutLinesInput).output(workedOutLines),
  /** accounting.edit. CONFLICT `stale`, `opening_sent`, `control_account`, `account_off`. */
  setLine: ledger.input(setOpeningLineInput).output(openingRound),
  /** accounting.edit. CONFLICT `stale`, `opening_sent`. */
  removeLine: ledger.input(removeOpeningLineInput).output(openingRound),
  /** accounting.edit. Replaces every typed line, or changes nothing when a row has a problem. */
  importLines: ledger.input(importOpeningLinesInput).output(importOpeningLinesResult),
  /** accounting.edit. One typed 3200 line for the difference; balanced already: no-op. */
  balanceWithEquity: ledger.input(balanceOpeningsInput).output(openingRound),
  /**
   * accounting.edit. CONFLICT `not_balanced`, `start_not_set`, `opening_sent`, `books_locked`,
   * `too_many_lines`; BAD_REQUEST `start_not_past`; the engine's no-rule refusal.
   */
  send: ledger.input(sendOpeningsInput).output(sendOpeningsResult),
  /** accounting.edit. CONFLICT `not_started`, `books_locked`. An open adjustment is returned. */
  adjust: ledger.input(openingsEntityInput).output(openingRound),
}

export const accountingContract = { chart: chartContract }

/** The full slice 3 Accounting surface, for typing the web against before PR 3 wires it. */
export const accountingSlice3Contract = {
  ...accountingContract,
  books: booksContract,
  openings: openingsContract,
}
export type AccountingSlice3Contract = typeof accountingSlice3Contract
