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
// projectScope; a staged job is its creator's alone (NOT_FOUND to anyone else). Mounted under
// `sales.registerImport` with the router (PR 2): registering it before the handlers exist would
// need stubs.
const sales = forFeature('sales')

export const salesRegisterImportContract = {
  /**
   * sales.create. Discards the caller's earlier staged job on the project. NOT_FOUND; CONFLICT
   * `project_archived`, `too_many_imports`; BAD_REQUEST `too_many_rows`, `mapping_incomplete`,
   * `paid_to_date_not_allowed` (paid columns without finance.create in the company, or finance off).
   */
  start: sales.input(startRegisterImportInput).output(z.object({ jobId: z.string() })),
  /** sales.create. Idempotent per row number. CONFLICT `job_not_staged`; BAD_REQUEST `import_too_large`. */
  addRows: sales.input(addRegisterRowsInput).output(z.object({ received: z.number().int() })),
  /** sales.create. Checks every row against the project. CONFLICT `rows_missing`. */
  check: sales.input(registerJobInput).output(registerCounts),
  /** sales.create. The preview, in file order: the caller's own staged job only. */
  rows: sales.input(registerRowsInput).output(registerRows),
  /** sales.create. CONFLICT `stale`, `job_not_staged`; NOT_FOUND for an area of another project. */
  fixRow: sales
    .input(fixRegisterRowInput)
    .output(z.object({ row: registerRow, counts: registerCounts })),
  /** sales.create. A type, block or as-at date for every row of the group. */
  fixGroup: sales.input(fixRegisterGroupInput).output(registerCounts),
  /**
   * sales.create (and finance.create with paid to date). One transaction. CONFLICT
   * `rows_need_fixing`, `rows_changed` (nothing written), `job_not_staged`, `project_archived`.
   */
  commit: sales.input(registerJobInput).output(registerJobAndSummary),
  /** sales.create. Idempotent. */
  discard: sales.input(registerJobInput).output(z.object({ ok: z.literal(true) })),
  /** sales.view. The project's imports, newest first; staged ones only to their creator. */
  list: sales.input(listRegisterImportsInput).output(registerImportJobs),
  /**
   * sales.edit (and finance.edit with opening positions). CONFLICT `undo_expired`,
   * `already_undone`, `import_used` (naming the record).
   */
  undo: sales.input(registerJobInput).output(registerJobAndSummary),
}
