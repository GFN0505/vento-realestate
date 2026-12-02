import { z } from 'zod'
import { forFeature } from '../common/errors'
import { boqSummary, boqWaiting } from './costs-schema'
import {
  addBoqImportRowsInput,
  boqImportChangeInput,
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

const jobAndSummary = z.object({
  job: boqImportJob,
  summary: boqSummary,
  /** Sent for approval instead of done (decision 0038); null when it ran. */
  waiting: boqWaiting.nullable(),
})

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
  /**
   * projects.create. The preview, in file order: the caller's own job, an imported or undone one
   * in scope, or (read-only) a waiting one whose approval the caller can decide.
   */
  rows: costs.input(boqImportRowsInput).output(boqImportRows),
  /** projects.create. CONFLICT `stale`, `job_not_staged`. */
  fixRow: costs
    .input(fixBoqImportRowInput)
    .output(z.object({ row: boqImportRow, counts: boqImportCounts })),
  /** projects.create. Sets the phase for every item under a bill heading. */
  fixSection: costs.input(fixBoqImportSectionInput).output(boqImportCounts),
  /**
   * projects.create. One transaction. CONFLICT `rows_need_fixing`, `job_not_staged`,
   * `job_waiting`, `project_archived`, `too_many_items`, `phase_removed`. On a project whose
   * original budget is kept it goes through `projects.boq.change` with the import's total: the
   * job is then `waiting` (the engine's refusals as for BoQ items, and `too_many_waiting`).
   * TOO_MANY_REQUESTS past 30 BoQ changes a minute.
   */
  commit: costs.input(boqImportChangeInput).output(jobAndSummary),
  /** projects.create. Idempotent. */
  discard: costs.input(boqImportJobInput).output(z.object({ ok: z.literal(true) })),
  /** projects.view. The project's imports, newest first; staged ones only to their creator. */
  list: costs.input(listBoqImportsInput).output(boqImportJobs),
  /**
   * projects.view. The caller's own staged imports across the projects in their scope, and
   * those waiting for approval (`status`).
   */
  waiting: costs.input(waitingBoqImportsInput).output(boqWaitingImports),
  /**
   * projects.edit. CONFLICT `undo_expired`, `already_undone`, `import_costed` (slice 4),
   * `waiting_for_approval` (an Undo of it already waits), `too_many_waiting`. Through
   * `projects.boq.change` on a project whose original budget is kept, for `undoTotal`.
   * TOO_MANY_REQUESTS past 30 BoQ changes a minute.
   */
  undo: costs.input(boqImportChangeInput).output(jobAndSummary),
}
