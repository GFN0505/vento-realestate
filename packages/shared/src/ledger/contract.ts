import { z } from 'zod'
import { forFeature } from '../common/errors'
import { paginated } from '../common/schemas'
import { between, betweenInput } from './between'
import { booksEntityInput, booksList, booksRow, listBooksInput, updateBooksInput } from './books'
import {
  addFxRateInput,
  correctFxRateInput,
  fxRateRow,
  latestRates,
  listFxRatesInput,
  postRevaluationInput,
  postRevaluationResult,
  removeFxRateInput,
  revaluationCompany,
  revaluationCompanyInput,
  revaluationInput,
  revaluationPreview,
  revaluationRun,
  revaluationRunInput,
  withdrawFxRateInput,
} from './fx'
import {
  discardDraftInput,
  draftIdInput,
  draftList,
  journalDraft,
  listDraftsInput,
  reverseEntryInput,
  reverseEntryResult,
  saveDraftInput,
  sendDraftInput,
  sendDraftResult,
} from './manual'
import {
  closeChecklist,
  closeChecklistInput,
  closeCompanyInput,
  closeOverview,
  companyLock,
  lockInput,
  lockManyInput,
  lockManyResult,
  lockResult,
  reopenInput,
} from './month-lock'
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
  list: ledger.input(listBooksInput).output(booksList),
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

// Finance slice 5 (plan §4, §6; decision 0074): manual journals. Drafts, sending, posting and
// reversing ride `finance.ledger`; Between companies rides `finance.intercompany`. Accounting view
// to read, create ("draft journals") to change, company level; a company or record outside scope
// or organization is NOT_FOUND. Line refusals carry `{ position, field }` in `data`.

/** Journal drafts, per company. */
export const journalDraftsContract = {
  /** accounting.view. Drafts and sent drafts, newest change first, with both chips' counts. */
  list: ledger.input(listDraftsInput).output(draftList),
  /** accounting.view. With what would stop it being sent (`problems`). */
  get: ledger.input(draftIdInput).output(journalDraft),
  /**
   * accounting.create. A new draft (the same `clientKey` returns it again) or a change at
   * `version`. CONFLICT `stale`, `draft_sent`, `draft_closed`, `books_not_started`,
   * `books_locked`, `books_before_start`, `control_account`, `account_off`, `account_dimension`;
   * BAD_REQUEST `date_in_future`, `fx_needed`, `fx_not_needed`, `fx_after_date`,
   * `project_needed`, `project_other_company`, `counterparty_needed`, `counterparty_invalid`,
   * `amount_zero`.
   */
  save: ledger.input(saveDraftInput).output(journalDraft),
  /**
   * accounting.create. Saves, then sends for approval. As save, plus CONFLICT `not_balanced`,
   * `too_few_lines`, the engine's `no_rule` and `no_approver` (nothing saved); BAD_REQUEST
   * `reason_required`.
   */
  send: ledger.input(sendDraftInput).output(sendDraftResult),
  /** accounting.create. Idempotent. CONFLICT `stale`, `draft_sent`, `draft_closed` (posted). */
  discard: ledger.input(discardDraftInput).output(journalDraft),
}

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
  drafts: journalDraftsContract,
  /**
   * accounting.create. Manual entries only (NOT_FOUND otherwise). CONFLICT `already_reversed`,
   * `is_reversal`, `reversal_waiting`, `books_locked`, `books_before_start`, `account_off`, the
   * engine's `no_rule`; BAD_REQUEST `date_in_future`, `before_original`.
   */
  reverse: ledger.input(reverseEntryInput).output(reverseEntryResult),
}

/** One account's lines with running balances. */
export const accountLedgerContract = {
  /**
   * accounting.view. In ledger order (0072), each line's balance the same on any page.
   * BAD_REQUEST `period_order`. An account never on in the company: empty, `on: false`.
   */
  accountLines: ledger.input(accountLinesInput).output(accountLedger),
  /** accounting.export, two-step. CSV. BAD_REQUEST `too_many_lines` over 50,000. */
  export: ledger.input(accountLedgerExportInput).output(z.file()),
}

/** The trial balance as at a day, the year rolled on read. */
export const trialBalanceContract = {
  /** accounting.view. A company whose books haven't started: no rows, with its status. */
  get: ledger.input(trialBalanceInput).output(trialBalance),
  /** accounting.export, two-step. CSV. */
  export: ledger.input(trialBalanceExportInput).output(z.file()),
}

/** Money owed inside the group, pair by pair (`finance.intercompany`). */
export const betweenCompaniesContract = {
  /**
   * accounting.view, company level. Only pairs with both companies in scope. NOT_FOUND for an
   * `entityId` outside scope (and, first, with `finance.intercompany` off).
   */
  get: forFeature('finance.intercompany').input(betweenInput).output(between),
}

// Finance slice 6 (plan §4, §6; decisions 0063, 0075 and 0076): month locking, per company. Every
// procedure rides `finance.close`; the lock refusals on posting paths don't (they exist whatever
// the flag says). Accounting view to read, edit ("lock months") to lock and ask to reopen,
// company level; a company outside scope or organization is NOT_FOUND.
const close = forFeature('finance.close')

export const closeContract = {
  /**
   * accounting.view. Every company in scope with its lock and next month; `through` is the latest
   * ended month-end. FORBIDDEN `company_level_required`.
   */
  overview: close.input(z.strictObject({})).output(closeOverview),
  /** accounting.view. The company's lock, what it can lock or reopen, and its history. */
  company: close.input(closeCompanyInput).output(companyLock),
  /**
   * accounting.view. The close checklist for the span ending `through`, worked out on read.
   * BAD_REQUEST `not_month_end`; CONFLICT `books_not_started`.
   */
  checklist: close.input(closeChecklistInput).output(closeChecklist),
  /**
   * accounting.edit, two-step. BAD_REQUEST `not_month_end`, `reason_required`; CONFLICT
   * `books_not_started`, `catching_up`, `catch_up_stopped`, `month_not_ended`, `before_books`,
   * `already_locked`, `reopen_waiting`, `lock_changed`, `checklist_changed`, `entity_archived`.
   */
  lock: close.input(lockInput).output(lockResult),
  /**
   * accounting.edit, two-step. Each company in its own transaction; refusals come back per company
   * in `results`. BAD_REQUEST `not_month_end`.
   */
  lockMany: close.input(lockManyInput).output(lockManyResult),
  /**
   * accounting.edit, two-step. Sends *Reopen a month* for approval (a sole owner's runs at once).
   * BAD_REQUEST `not_month_start`; CONFLICT `not_locked`, `lock_changed`, `books_not_started`,
   * `entity_archived`, the engine's `no_rule` and `approval_pending`.
   */
  reopen: close.input(reopenInput).output(lockResult),
}

// Finance slice 7 (plan §4, §6; decisions 0077 and 0078): FX rates and revaluation, on
// `finance.ledger`. Rates are the organization's: Accounting view to read; create in any company
// to add; edit with every company (FORBIDDEN `all_entities_required`) to correct, remove or
// withdraw. Revaluation is per company, company level: view to read, create in that company to
// post. A company outside scope or organization is NOT_FOUND. Two-step for everything above view.

export const fxRatesContract = {
  /** accounting.view. Newest rate date first; live only unless `withdrawn`. 120 a minute. */
  list: ledger.input(listFxRatesInput).output(paginated(fxRateRow)),
  /** accounting.view. What Vento Real Estate offers today per currency, with the week's change. */
  latest: ledger.input(z.strictObject({})).output(latestRates),
  /**
   * accounting.create. CONFLICT `rate_exists` (`rateId`), `rate_jump` (`previous`, `percent`)
   * until `confirmJump`; BAD_REQUEST `date_in_future`. 30 a minute.
   */
  add: ledger.input(addFxRateInput).output(fxRateRow),
  /** accounting.edit, every company. CONFLICT `stale`, `rate_used`, `rate_withdrawn`, `rate_jump`. */
  correct: ledger.input(correctFxRateInput).output(fxRateRow),
  /** accounting.edit, every company. CONFLICT `stale`, `rate_used`, `rate_withdrawn`. */
  remove: ledger.input(removeFxRateInput).output(z.void()),
  /** accounting.edit, every company. CONFLICT `stale`, `rate_withdrawn`, `rate_not_used`. */
  withdraw: ledger.input(withdrawFxRateInput).output(fxRateRow),
}

export const revaluationContract = {
  /** accounting.view, company level. The revaluable dates, their last runs and the history. */
  company: ledger.input(revaluationCompanyInput).output(revaluationCompany),
  /**
   * accounting.view, company level. Worked out on read, never stored; blocked states come back
   * inside. BAD_REQUEST `not_revaluable_date`, `rate_not_offered`.
   */
  preview: ledger.input(revaluationInput).output(revaluationPreview),
  /**
   * accounting.create in the company, two-step. One transaction: run, inputs, entry, audit.
   * BAD_REQUEST `not_revaluable_date`, `rate_not_offered`; CONFLICT `books_not_started`,
   * `catching_up`, `catch_up_stopped`, `books_locked`, `before_books`, `not_reached`,
   * `start_locked`, `rate_missing`, `account_unusable`, `revaluation_changed`,
   * `nothing_to_revalue`. 10 a minute.
   */
  post: ledger.input(postRevaluationInput).output(postRevaluationResult),
  /** accounting.view, company level. A posted run with its stored inputs. */
  run: ledger.input(revaluationRunInput).output(revaluationRun),
}

export const fxContract = { rates: fxRatesContract, revaluation: revaluationContract }

export const accountingContract = {
  chart: chartContract,
  books: booksContract,
  openings: openingsContract,
  journals: journalsContract,
  ledger: accountLedgerContract,
  trialBalance: trialBalanceContract,
  betweenCompanies: betweenCompaniesContract,
  close: closeContract,
  fx: fxContract,
}
