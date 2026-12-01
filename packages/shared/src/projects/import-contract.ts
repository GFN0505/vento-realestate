import { z } from 'zod'
import { forFeature } from '../common/errors'
import { boqSummary } from './costs-schema'
import {
  addBoqImportRowsInput,
  boqImportCounts,
  boqImportJob,
  boqImportJobInput,
  boqImportJobs,
  boqImportRow,
  boqImportRows,
  boqImportRowsInput,
  boqWaitingImports,
  fixBoqImportRowInput,
  fixBoqImportSectionInput,
  listBoqImportsInput,
  startBoqImportInput,
  waitingBoqImportsInput,
} from './import-schema'

// Import BoQ (plan §5, decision 0033). Gated on `projects.costs` here and on `platform.import` in
// the service (either unavailable → NOT_FOUND). A staged job is its creator's alone: anyone else
// gets NOT_FOUND. Projects go through projectScope.
const costs = forFeature('projects.costs')

const jobAndSummary = z.object({ job: boqImportJob, summary: boqSummary })

export const projectBoqImportContract = {
  /**
   * projects.create. Discards the caller's earlier staged job on this project. NOT_FOUND;
   * CONFLICT `project_archived`, `entity_archived`; BAD_REQUEST `too_many_rows`,
   * `mapping_incomplete`.
   */
  start: costs.input(startBoqImportInput).output(z.object({ jobId: z.string() })),
  /** projects.create. Idempotent per row number. CONFLICT `job_not_staged`; BAD_REQUEST `too_many_rows`. */
  addRows: costs.input(addBoqImportRowsInput).output(z.object({ received: z.number().int() })),
  /** projects.create. Reads sections and phases in row order, then checks every row. CONFLICT `rows_missing`. */
  check: costs.input(boqImportJobInput).output(boqImportCounts),
  /** projects.create. The preview, in file order. */
  rows: costs.input(boqImportRowsInput).output(boqImportRows),
  /** projects.create. CONFLICT `stale`, `job_not_staged`. */
  fixRow: costs
    .input(fixBoqImportRowInput)
    .output(z.object({ row: boqImportRow, counts: boqImportCounts })),
  /** projects.create. Sets the phase for every item under a bill heading. */
  fixSection: costs.input(fixBoqImportSectionInput).output(boqImportCounts),
  /**
   * projects.create. One transaction. CONFLICT `rows_need_fixing`, `job_not_staged`,
   * `project_archived`, `too_many_items`, `phase_removed`.
   */
  commit: costs.input(boqImportJobInput).output(jobAndSummary),
  /** projects.create. Idempotent. */
  discard: costs.input(boqImportJobInput).output(z.object({ ok: z.literal(true) })),
  /** projects.view. The project's imports, newest first; staged ones only to their creator. */
  list: costs.input(listBoqImportsInput).output(boqImportJobs),
  /** projects.view. The caller's own staged imports across the projects in their scope. */
  waiting: costs.input(waitingBoqImportsInput).output(boqWaitingImports),
  /** projects.edit. CONFLICT `undo_expired`, `already_undone`, `import_costed` (slice 4). */
  undo: costs.input(boqImportJobInput).output(jobAndSummary),
}
