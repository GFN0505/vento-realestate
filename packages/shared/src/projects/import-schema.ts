import { z } from 'zod'
import { approvalReason } from '../approvals/outcome'
import { id, paginated, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_MESSAGE, hasHiddenCharacters } from '../common/text'
import {
  columnLetter,
  IMPORT_BATCH_ROWS,
  IMPORT_ROW_KINDS,
  IMPORT_ROW_STATUSES,
  IMPORT_STATUSES,
  importProblem,
  MAX_IMPORT_CELL,
  MAX_IMPORT_FILE_BYTES,
} from '../import/schema'
import { BOQ_IMPORT_FIELDS } from './boq-import'
import { PROJECT_PHASES } from './catalog'

// The BoQ import's procedures (plan §5, PR 2). The server receives the mapped cells as text and
// checks every value itself (decision 0033); these shapes only bound what it accepts.

export const boqImportField = z.enum(BOQ_IMPORT_FIELDS)
const phase = z.enum(PROJECT_PHASES)
const expectedVersion = z.number().int().min(1)

export const startBoqImportInput = z.strictObject({
  projectId: id,
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((v) => !hasHiddenCharacters(v), { message: HIDDEN_CHARACTERS_MESSAGE }),
  fileBytes: z
    .number()
    .int()
    .min(1)
    .max(MAX_IMPORT_FILE_BYTES, { message: 'Choose a file of 10 MB or less.' }),
  fileSha256: z.string().regex(/^[0-9a-f]{64}$/),
  sheetName: z
    .string()
    .trim()
    .max(100)
    .refine((v) => !hasHiddenCharacters(v), { message: HIDDEN_CHARACTERS_MESSAGE })
    .nullish(),
  headerRow: z.number().int().min(1).max(1_000_000),
  mapping: z.partialRecord(boqImportField, columnLetter),
  /**
   * Rows after the heading row, as the browser counted them. The 5,000 limit is the service's
   * (BAD_REQUEST `too_many_rows` names the count), so this only bounds the number.
   */
  rowCount: z.number().int().min(1).max(1_000_000),
})
export type StartBoqImportInput = z.input<typeof startBoqImportInput>

/** No NUL: Postgres text can't hold it, and no spreadsheet cell needs one. */
const cell = (max: number) =>
  z
    .string()
    .max(max)
    .refine((v) => !v.includes('\u0000'), { message: 'Remove the NUL character from this cell' })

/**
 * Per-field bounds on what a row may carry (security H1). They bound resources only: the row
 * checker applies the BoQ's own limits (unit 16, item ref 20, material 80) as fixable problems,
 * so a long unit in a QS file shows in the preview instead of refusing the whole batch.
 */
export const BOQ_CELL_LIMITS: Record<(typeof BOQ_IMPORT_FIELDS)[number], number> = {
  description: MAX_IMPORT_CELL,
  specification: MAX_IMPORT_CELL,
  unit: 40,
  quantity: 40,
  rate: 40,
  amount: 40,
  phase: 120,
  itemRef: 40,
  material: 120,
  area: 80,
}

const cells = z.strictObject(
  Object.fromEntries(BOQ_IMPORT_FIELDS.map((f) => [f, cell(BOQ_CELL_LIMITS[f]).optional()])) as {
    [K in (typeof BOQ_IMPORT_FIELDS)[number]]: z.ZodOptional<ReturnType<typeof cell>>
  },
)

export const addBoqImportRowsInput = z.strictObject({
  jobId: id,
  rows: z
    .array(z.strictObject({ rowNumber: z.number().int().min(1).max(1_000_000), cells }))
    .min(1)
    .max(IMPORT_BATCH_ROWS)
    .refine((v) => new Set(v.map((r) => r.rowNumber)).size === v.length, {
      message: 'Send each row once',
    }),
})

export const boqImportJobInput = z.strictObject({ jobId: id })

/**
 * Import and Undo: on a project whose original budget is kept they wait for approval (decision
 * 0038), and `reason` is the approver's **Why?**, asked only when a rule applies.
 */
export const boqImportChangeInput = z.strictObject({ jobId: id, reason: approvalReason.optional() })

export const boqImportRowsInput = paginationInput.extend({
  jobId: id,
  status: z.enum(['needs_fix', 'all']).default('all'),
})

const typedMoney = z.string().trim().max(40)

export const fixBoqImportRowInput = z.strictObject({
  jobId: id,
  rowNumber: z.number().int().min(1),
  expectedVersion,
  set: z
    .strictObject({
      phase: phase.optional(),
      description: z.string().trim().max(MAX_IMPORT_CELL).optional(),
      unit: z.string().trim().max(MAX_IMPORT_CELL).optional(),
      quantity: typedMoney.optional(),
      rate: typedMoney.optional(),
      material: z.union([z.enum(['create', 'unlinked']), z.strictObject({ id })]).optional(),
      /** Mark as item (bring back a row read as a subtotal), or mark as a subtotal. */
      kind: z.enum(['item', 'subtotal']).optional(),
      /** null: Leave blank. */
      areaId: id.nullable().optional(),
      skip: z.boolean().optional(),
    })
    .refine((v) => Object.keys(v).length > 0, { message: 'Change something first' }),
})

export const fixBoqImportSectionInput = z.strictObject({
  jobId: id,
  section: z.string().trim().min(1).max(120),
  phase,
})

export const listBoqImportsInput = paginationInput.extend({ projectId: id })

// ---------------------------------------------------------------------------------------------
// Outputs

const displayMoney = z.string().regex(/^-?\d+\.\d{2}$/)

export const boqImportCounts = z.object({
  ready: z.number().int().min(0),
  needsFix: z.number().int().min(0),
  skipped: z.number().int().min(0),
  headings: z.number().int().min(0),
  subtotals: z.number().int().min(0),
  fileTotal: displayMoney,
  total: displayMoney,
  perPhase: z.array(z.object({ phase, items: z.number().int().min(0), total: displayMoney })),
  newMaterials: z.number().int().min(0),
  /** Rows received so far, of `rowCount` declared at start. */
  received: z.number().int().min(0),
  rowCount: z.number().int().min(1),
})
export type BoqImportCountsOutput = z.infer<typeof boqImportCounts>

export const boqImportRow = z.object({
  rowNumber: z.number().int(),
  kind: z.enum(IMPORT_ROW_KINDS),
  status: z.enum(IMPORT_ROW_STATUSES),
  values: z.object({
    description: z.string().nullable(),
    specification: z.string().nullable(),
    unit: z.string().nullable(),
    quantity: z.string().nullable(),
    rate: z.string().nullable(),
    amount: z.string().nullable(),
    fileAmount: z.string().nullable(),
    section: z.string().nullable(),
    itemRef: z.string().nullable(),
    materialName: z.string().nullable(),
    areaName: z.string().nullable(),
  }),
  phase: phase.nullable(),
  material: z
    .union([z.object({ id, name: z.string() }), z.object({ newName: z.string() })])
    .nullable(),
  area: z.object({ id, name: z.string() }).nullable(),
  problems: z.array(importProblem),
  version: z.number().int().min(1),
})
export type BoqImportRow = z.infer<typeof boqImportRow>

export const boqImportJob = z.object({
  id,
  fileName: z.string(),
  status: z.enum(IMPORT_STATUSES),
  createdBy: z.object({ name: z.string() }),
  createdAt: z.iso.datetime(),
  importedAt: z.iso.datetime().nullable(),
  importedBy: z.object({ name: z.string() }).nullable(),
  undoneAt: z.iso.datetime().nullable(),
  undoneBy: z.object({ name: z.string() }).nullable(),
  /** Items it added that are still on the BoQ (0 once undone). */
  itemCount: z.number().int().min(0),
  /** What it imported, from its summary; null while staged. */
  total: displayMoney.nullable(),
  /**
   * What Undo would remove now: the sum of its items as they are (edits included), which is the
   * amount an Undo's approval is asked for (review 5). null unless it's imported.
   */
  undoTotal: displayMoney.nullable(),
  undoUntil: z.iso.datetime().nullable(),
  /** Imported, within 7 days, and the viewer may edit the BoQ. */
  canUndo: z.boolean(),
  /** Its items changed by hand since (Undo removes them too, question 12). */
  editedSince: z.number().int().min(0),
  /**
   * The approval request it waits for (status `waiting`, decision 0038), or the one that
   * approved it; null otherwise. A rejected, expired or cancelled request returns it to `staged`.
   */
  approvalRequestId: id.nullable(),
  /**
   * What it asks (or last asked) approval to add, from the request: set while it's `waiting`, and
   * while it's `staged` with `lastRequest`; null otherwise. `itemCount` and `total` stay what's
   * on the BoQ and what was imported, so they read 0 and null until it's imported.
   */
  requestedItems: z.number().int().min(0).nullable(),
  requestedTotal: displayMoney.nullable(),
  /**
   * Why a staged import is staged again: the approval request it last waited on, which ended
   * without running. Only while it's staged, and only to its maker; null otherwise.
   */
  lastRequest: z
    .object({
      requestId: id,
      status: z.enum(['rejected', 'expired', 'cancelled']),
      /** Who rejected or cancelled it; null when it ran out (or its maker left). */
      by: z.object({ name: z.string() }).nullable(),
      /** The rejecting approver's comment, if any. */
      comment: z.string().nullable(),
      /** When it ended. */
      at: z.iso.datetime(),
    })
    .nullable(),
})
export type BoqImportJob = z.infer<typeof boqImportJob>

export const boqImportJobs = paginated(boqImportJob)

/** One of the caller's own waiting imports, on any project in their scope (the way out of too_many_imports). */
export const boqWaitingImport = z.object({
  id,
  /** `waiting`: sent for approval; cancel the request from Approvals to free its place. */
  status: z.enum(['staged', 'waiting']),
  fileName: z.string(),
  createdAt: z.iso.datetime(),
  projectId: id,
  projectName: z.string(),
})
export type BoqWaitingImport = z.infer<typeof boqWaitingImport>
export const boqWaitingImports = paginated(boqWaitingImport)
export const waitingBoqImportsInput = paginationInput
export const boqImportRows = paginated(boqImportRow)
