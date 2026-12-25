import { z } from 'zod'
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
import {
  accountLedger,
  accountLedgerExportInput,
  accountLinesInput,
  entryDetail,
  entryLines,
  entryLinesInput,
  journalEntryInput,
  journalList,
  listJournalsInput,
  trialBalance,
  trialBalanceExportInput,
  trialBalanceInput,
} from './views'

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

// Finance slice 3 (plan §4): books settings and opening balances, per company.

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

// Finance slice 4 (plan §4, §6; decisions 0072 and 0073): the ledger's reads, per company.
// Accounting view (export for the CSVs) and company level: a member limited to projects gets
// FORBIDDEN `company_level_required`; a company or record outside scope or organization is
// NOT_FOUND. 120 reads a minute; 10 exports a minute.

/** Journals and each entry. */
export const journalsContract = {
  /**
   * accounting.view. In ledger order's reverse (date) or JE number (posted). BAD_REQUEST
   * `period_order`. A `q` that isn't a JE, RCT, GRN or SUB number gives an empty page with
   * `notAReference`.
   */
  list: ledger.input(listJournalsInput).output(journalList),
  /** accounting.view. NOT_FOUND for another organization's entry or a company outside scope. */
  get: ledger.input(journalEntryInput).output(entryDetail),
  /** accounting.view. 100 lines a page: the opening entry can hold 10,000+. */
  lines: ledger.input(entryLinesInput).output(entryLines),
}

/** One account's lines with running balances (built in PR 2). */
export const accountLedgerContract = {
  /**
   * accounting.view. In ledger order (0072), each line's balance the same on any page.
   * BAD_REQUEST `period_order`. An account never on in the company: empty, `on: false`.
   */
  accountLines: ledger.input(accountLinesInput).output(accountLedger),
  /** accounting.export, two-step. CSV. BAD_REQUEST `too_many_lines` over 50,000. */
  export: ledger.input(accountLedgerExportInput).output(z.file()),
}

/** The trial balance as at a day, the year rolled on read (built in PR 2). */
export const trialBalanceContract = {
  /** accounting.view. A company whose books haven't started: no rows, with its status. */
  get: ledger.input(trialBalanceInput).output(trialBalance),
  /** accounting.export, two-step. CSV. */
  export: ledger.input(trialBalanceExportInput).output(z.file()),
}

export const accountingContract = {
  chart: chartContract,
  books: booksContract,
  openings: openingsContract,
  journals: journalsContract,
  // PR 2 adds `ledger: accountLedgerContract` and `trialBalance: trialBalanceContract` here with
  // their handlers: the router must implement every procedure in the tree.
}
