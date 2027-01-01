import { z } from 'zod'
import { forFeature } from '../common/errors'
import {
  addStatementRowsInput,
  bankItemInput,
  bankItemOutput,
  confirmLinesInput,
  confirmLinesOutput,
  importStatementInput,
  importStatementOutput,
  latestStatements,
  latestStatementsInput,
  leaveLineInput,
  lineMatchPreview,
  lineMatchPreviewInput,
  linkLineInput,
  listStatementsInput,
  matchLineInput,
  matchLineOutput,
  noticeLines,
  noticeLinesInput,
  recheckOutput,
  skipStatementRowInput,
  startStatementInput,
  statementDetail,
  statementGetInput,
  statementIdInput,
  statementJobInput,
  statementLineList,
  statementLineRow,
  statementLinesInput,
  statementList,
  statementPreview,
  statementQueue,
  statementQueueInput,
  undoStatementOutput,
} from './schema'

// Bank statement import and matching (Finance slice 14 plan §4, §6; decisions 0094, 0095), on
// `finance.bank_import` (not `platform.import`, owner §13 Q5). NOT_FOUND for another
// organization's or an out-of-scope company's ids, a staged job of someone else, and for members
// limited to projects (company money); FORBIDDEN with the "Only … can" words.

const statements = forFeature('finance.bank_import')

export const statementsContract = {
  /**
   * finance.create. Discards the caller's earlier staged statement on the account. CONFLICT
   * `account_not_bank`, `account_archived`, `too_many_imports`; BAD_REQUEST `mapping_incomplete`,
   * `too_many_rows`.
   */
  start: statements.input(startStatementInput).output(z.object({ jobId: z.string() })),
  /** finance.create. Up to 500 rows, idempotent per row number. CONFLICT `job_not_staged`. */
  addRows: statements.input(addStatementRowsInput).output(z.object({ received: z.number().int() })),
  /** finance.create. Reads every row again; counts, the dedupe probe and continuity. */
  preview: statements.input(statementJobInput).output(statementPreview),
  /** finance.create. Skip (or un-skip) a row that can't be read. */
  skipRow: statements.input(skipStatementRowInput).output(statementPreview),
  /**
   * finance.create. One transaction under the account's lock: lines, proposals, the column map.
   * BAD_REQUEST `rows_unread`, `period_to_invalid`, `closing_needed`; CONFLICT `job_not_staged`.
   */
  import: statements.input(importStatementInput).output(importStatementOutput),
  /** finance.create. Within 7 days, nothing matched. CONFLICT `undo_matched`, `undo_expired`. */
  undo: statements.input(statementIdInput).output(undoStatementOutput),
  /** finance.view. The account's statements, newest first. */
  list: statements.input(listStatementsInput).output(statementList),
  /** finance.view. The statement, its balance check, tab counts and the bulk button's total. */
  get: statements.input(statementGetInput).output(statementDetail),
  /** finance.view. One tab's lines, in date order. */
  lines: statements.input(statementLinesInput).output(statementLineList),
  /** finance.view. Each bank account's latest statement with its balance check (the card). */
  latest: statements.input(latestStatementsInput).output(latestStatements),
  /** finance.create. Runs the exact rules again on the statement's unmatched lines. */
  recheck: statements.input(statementIdInput).output(recheckOutput),
  /**
   * finance.create, no approval. Up to 25 lines, each in its own transaction; a line whose
   * proposal changed since it was read is skipped with the words.
   */
  confirm: statements.input(confirmLinesInput).output(confirmLinesOutput),
  /**
   * finance.create. Link a line to an existing receipt or settlement. CONFLICT `line_not_open`,
   * `line_direction`, `not_a_candidate`.
   */
  link: statements.input(linkLineInput).output(statementLineRow),
  /** finance.create. What **Match and issue receipt** would do. CONFLICT as matchLine. */
  matchPreview: statements.input(lineMatchPreviewInput).output(lineMatchPreview),
  /**
   * finance.create, no approval. A normal receipt from the line (rule 8 dating). CONFLICT
   * `line_not_open`, `line_before_start`, `line_direction`, `allocation_changed`,
   * `subscription_closed`, `wrong_currency`, `possible_duplicate_receipt`; BAD_REQUEST `fx_needed`.
   */
  matchLine: statements.input(matchLineInput).output(matchLineOutput),
  /** finance.create. **Leave for later**: a note on an unmatched credit. */
  leaveLine: statements.input(leaveLineInput).output(statementLineRow),
  /** finance.view. Unmatched money in → Bank statements: the member's companies, oldest first. */
  unmatched: statements.input(statementQueueInput).output(statementQueue),
  /**
   * finance.view, with `finance.payment_page` too (NOT_FOUND without it). Three ways to get paid
   * B4: the open credits proposing the notice's sale, for its amount (a suggestion, never Exact).
   */
  noticeLines: statements.input(noticeLinesInput).output(noticeLines),
  /**
   * PR 2. accounting.create and `finance.ledger`, no approval. CONFLICT `template_direction`,
   * `line_not_open`, `books_not_started`, `fx_rate_missing`.
   */
  bankItem: statements.input(bankItemInput).output(bankItemOutput),
}
