import { forFeature } from '../common/errors'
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

export const accountingContract = { chart: chartContract }
