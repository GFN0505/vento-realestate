import { z } from 'zod'
import { forFeature } from '../common/errors'
import {
  addRegisterRowsInput,
  fixRegisterGroupInput,
  fixRegisterRowInput,
  listRegisterImportsInput,
  registerCounts,
  registerImportJobs,
  registerJobAndSummary,
  registerJobInput,
  registerRow,
  registerRows,
  registerRowsInput,
  startRegisterImportInput,
} from './register-import-schema'

// Import existing sales (Sales slice 5 plan §4, decision 0048). Gated on `sales` here and on
// `platform.import` in the service (either unavailable → NOT_FOUND). Every procedure goes through
// projectScope; a staged job is its creator's alone (NOT_FOUND to anyone else). Importing and
// Undo are Owners' and Admins' only (owner, 14 Dec 2026: imported sales are active without the
// KYC gate): FORBIDDEN `owner_or_admin_only` after the Sales permission check. The history (list)
// stays open to Sales view.
const sales = forFeature('sales')

export const salesRegisterImportContract = {
  /**
   * sales.create, Owner or Admin. Discards the caller's earlier staged job on the project. NOT_FOUND; CONFLICT
   * `project_archived`, `too_many_imports`; BAD_REQUEST `too_many_rows`, `mapping_incomplete`,
   * `paid_to_date_not_allowed` (paid columns without finance.create in the company, or finance off).
   */
  start: sales.input(startRegisterImportInput).output(z.object({ jobId: z.string() })),
  /** sales.create, Owner or Admin. Idempotent per row number. CONFLICT `job_not_staged`; BAD_REQUEST `import_too_large`. */
  addRows: sales.input(addRegisterRowsInput).output(z.object({ received: z.number().int() })),
  /** sales.create, Owner or Admin. Checks every row against the project. CONFLICT `rows_missing`. */
  check: sales.input(registerJobInput).output(registerCounts),
  /** sales.create, Owner or Admin. The preview, in file order: the caller's own staged job only. */
  rows: sales.input(registerRowsInput).output(registerRows),
  /** sales.create, Owner or Admin. CONFLICT `stale`, `job_not_staged`; NOT_FOUND for an area of another project. */
  fixRow: sales
    .input(fixRegisterRowInput)
    .output(z.object({ row: registerRow, counts: registerCounts })),
  /** sales.create, Owner or Admin. A type, block or as-at date for every row of the group. */
  fixGroup: sales.input(fixRegisterGroupInput).output(registerCounts),
  /**
   * sales.create, Owner or Admin (and finance.create with paid to date). One transaction. CONFLICT
   * `rows_need_fixing`, `rows_changed` (nothing written), `job_not_staged`, `project_archived`.
   */
  commit: sales.input(registerJobInput).output(registerJobAndSummary),
  /** sales.create, Owner or Admin. Idempotent. */
  discard: sales.input(registerJobInput).output(z.object({ ok: z.literal(true) })),
  /** sales.view. The project's imports, newest first; staged ones only to their creator. */
  list: sales.input(listRegisterImportsInput).output(registerImportJobs),
  /**
   * sales.edit, Owner or Admin (and finance.edit with opening positions). CONFLICT `undo_expired`,
   * `already_undone`, `import_used` (naming the record).
   */
  undo: sales.input(registerJobInput).output(registerJobAndSummary),
}
