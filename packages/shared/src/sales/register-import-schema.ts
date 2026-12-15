import { z } from 'zod'
import { currency, id, isoDate, paginated, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_MESSAGE, hasHiddenCharacters } from '../common/text'
import {
  columnLetter,
  IMPORT_BATCH_ROWS,
  IMPORT_ROW_STATUSES,
  IMPORT_STATUSES,
  importProblem,
  MAX_IMPORT_FILE_BYTES,
} from '../import/schema'
import { UNIT_KINDS } from './catalog'
import { REGISTER_CELL_LIMITS, REGISTER_FIELDS, type RegisterField } from './register-import'

// The sales register import's procedures (Sales slice 5 plan §4). The server receives only the
// mapped cells as text and checks every value itself (decision 0033); these shapes only bound
// what it accepts. Row outputs carry what the preview shows to the person importing; once
// imported, a row keeps ids and flags only (NDPA: the history keeps no names or phones).

export const registerField = z.enum(REGISTER_FIELDS)
const fileText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !hasHiddenCharacters(v), { message: HIDDEN_CHARACTERS_MESSAGE })

export const startRegisterImportInput = z.strictObject({
  projectId: id,
  fileName: fileText(200).pipe(z.string().min(1)),
  fileBytes: z
    .number()
    .int()
    .min(1)
    .max(MAX_IMPORT_FILE_BYTES, { message: 'Choose a file of 10 MB or less.' }),
  fileSha256: z.string().regex(/^[0-9a-f]{64}$/),
  sheetName: fileText(100).nullish(),
  headerRow: z.number().int().min(1).max(1_000_000),
  mapping: z.partialRecord(registerField, columnLetter),
  /** As the browser counted them; the 2,000 limit is the service's (BAD_REQUEST `too_many_rows`). */
  rowCount: z.number().int().min(1).max(1_000_000),
})
export type StartRegisterImportInput = z.input<typeof startRegisterImportInput>

/** No NUL: Postgres text can't hold it, and no spreadsheet cell needs one. */
const cell = (max: number) =>
  z
    .string()
    .max(max)
    .refine((v) => !v.includes('\u0000'), { message: 'Remove the NUL character from this cell' })

const registerCells = z.strictObject(
  Object.fromEntries(REGISTER_FIELDS.map((f) => [f, cell(REGISTER_CELL_LIMITS[f]).optional()])) as {
    [K in RegisterField]: z.ZodOptional<ReturnType<typeof cell>>
  },
)

export const addRegisterRowsInput = z.strictObject({
  jobId: id,
  rows: z
    .array(
      z.strictObject({ rowNumber: z.number().int().min(1).max(1_000_000), cells: registerCells }),
    )
    .min(1)
    .max(IMPORT_BATCH_ROWS)
    .refine((v) => new Set(v.map((r) => r.rowNumber)).size === v.length, {
      message: 'Send each row once',
    }),
})

export const registerJobInput = z.strictObject({ jobId: id })

export const registerRowsInput = paginationInput.extend({
  jobId: id,
  filter: z.enum(['all', 'needs_fix']).default('all'),
})

const tz = z.string().trim().min(1).max(60)

/** One row's fix: Skip, Not the same person, a time zone, a block, a paid-as-at date. */
export const registerRowFix = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('skip') }),
  z.strictObject({ kind: z.literal('unskip') }),
  z.strictObject({ kind: z.literal('newBuyer') }),
  z.strictObject({ kind: z.literal('useMatch') }),
  z.strictObject({ kind: z.literal('timeZone'), tz }),
  z.strictObject({ kind: z.literal('block'), areaId: id.nullable() }),
  z.strictObject({ kind: z.literal('asAt'), date: isoDate }),
])
export type RegisterRowFix = z.infer<typeof registerRowFix>

export const fixRegisterRowInput = z.strictObject({
  jobId: id,
  rowNumber: z.number().int().min(1),
  version: z.number().int().min(1),
  fix: registerRowFix,
})

/** A fix for every row of a group: an unknown type, an unknown block, rows with no as-at date. */
export const fixRegisterGroupInput = z.discriminatedUnion('kind', [
  z.strictObject({
    jobId: id,
    kind: z.literal('type'),
    key: z.string().trim().min(1).max(80),
    fix: z.union([
      z.strictObject({ createKind: z.enum(UNIT_KINDS) }),
      z.strictObject({ unitTypeId: id }),
    ]),
  }),
  z.strictObject({
    jobId: id,
    kind: z.literal('block'),
    key: z.string().trim().min(1).max(80),
    fix: z.strictObject({ areaId: id.nullable() }),
  }),
  z.strictObject({
    jobId: id,
    kind: z.literal('asAt'),
    key: z.literal('missing'),
    fix: z.strictObject({ date: isoDate }),
  }),
])

export const listRegisterImportsInput = paginationInput.extend({ projectId: id })

// ---------------------------------------------------------------------------------------------
// Outputs

const amount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)
const count = z.number().int().min(0)

export const registerCounts = z.object({
  ready: count,
  needsFix: count,
  skipped: count,
  units: z.object({ new: count, existing: count }),
  sales: count,
  /** Ready sales with an Allocated on date. */
  allocated: count,
  buyers: z.object({ new: count, matched: count }),
  paid: z.array(z.object({ currency, amount })),
  blockedRows: count,
  groups: z.array(
    z.object({
      kind: z.enum(['type', 'block', 'asAt']),
      key: z.string(),
      label: z.string(),
      rows: count,
    }),
  ),
  /** Rows received so far, of `rowCount` declared at start. */
  received: count,
  rowCount: z.number().int().min(1),
})
export type RegisterCountsOutput = z.infer<typeof registerCounts>

/** A staged row as the preview shows it (the caller's own staged job only). */
export const registerRow = z.object({
  rowNumber: z.number().int(),
  status: z.enum(IMPORT_ROW_STATUSES),
  sold: z.boolean(),
  unit: z.object({
    number: z.string().nullable(),
    existing: z.boolean(),
    typeName: z.string().nullable(),
    newType: z.boolean(),
    blockName: z.string().nullable(),
    sizeSqm: z.string().nullable(),
  }),
  buyer: z
    .object({
      name: z.string().nullable(),
      phone: z.string().nullable(),
      email: z.string().nullable(),
      country: z.string().nullable(),
      match: z.object({ name: z.string(), via: z.enum(['phone', 'email']) }).nullable(),
      matchSetAside: z.boolean(),
    })
    .nullable(),
  sale: z
    .object({
      contractPrice: amount,
      currency,
      subscribedOn: isoDate,
      planName: z.string(),
      depositAmount: amount,
      months: z.number().int().min(0),
    })
    .nullable(),
  opening: z.object({ amount, currency, asAt: isoDate }).nullable(),
  problems: z.array(importProblem),
  version: z.number().int().min(1),
})
export type RegisterRow = z.infer<typeof registerRow>
export const registerRows = paginated(registerRow)

/** What an import added, from its summary: counts only, never a name. */
export const registerSummary = z.object({
  units: z.object({ new: count, existing: count }),
  sales: count,
  /** Sales recorded allocated (Allocated on); imports before slice 6 stored none. */
  allocated: count.default(0),
  buyers: z.object({ new: count, matched: count }),
  /** Buyers it created, all with KYC "Not collected". */
  kycNotCollected: count,
  paid: z.array(z.object({ currency, amount })),
  typesCreated: count,
  /** "No land linked to Parkview Residences yet" (question 11). */
  noLandLinked: z.boolean(),
})
export type RegisterSummary = z.infer<typeof registerSummary>

export const registerImportJob = z.object({
  id,
  fileName: z.string(),
  status: z.enum(IMPORT_STATUSES),
  createdBy: z.object({ name: z.string() }),
  createdAt: z.iso.datetime(),
  importedAt: z.iso.datetime().nullable(),
  undoneAt: z.iso.datetime().nullable(),
  undoUntil: z.iso.datetime().nullable(),
  summary: registerSummary.nullable(),
  /** Imported, within 7 days, and the viewer may undo it. */
  canUndo: z.boolean(),
})
export type RegisterImportJob = z.infer<typeof registerImportJob>
export const registerImportJobs = paginated(registerImportJob)

export const registerJobAndSummary = z.object({ job: registerImportJob, summary: registerSummary })
