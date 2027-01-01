import { z } from 'zod'
import { currency, id, isoDate, paginated, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_MESSAGE, hasHiddenCharacters } from '../common/text'
import {
  columnLetter,
  IMPORT_BATCH_ROWS,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
} from '../import/schema'
import { receiptFx } from '../payments/receipts-schema'
import { settlementNote } from '../paystack/settlement-schema'
import {
  STATEMENT_CELL_LIMITS,
  STATEMENT_FIELDS,
  STATEMENT_STYLES,
  type StatementField,
} from './import'

// Bank statement import and matching (Finance slice 14 plan §4; decisions 0094, 0095). The whole
// slice's contract, so the screens build against it while the API lands: PR 1 serves every
// procedure but `bankItem`, PR 2 that one and the journal's `clears` (ledger/manual.ts). A statement line's figures
// are the bank's and never change; its proposal is worked out (refreshed by Check again); its
// match is set by a person and cleared only by a reversal.

export const BANK_LINE_DIRECTIONS = ['credit', 'debit'] as const
export const bankLineDirection = z.enum(BANK_LINE_DIRECTIONS)
export type BankLineDirection = z.infer<typeof bankLineDirection>

/** What the exact rules found for a line (plan §2 rule 5), first that applies. */
export const BANK_LINE_PROPOSALS = [
  'already_recorded',
  'settlement',
  'exact',
  'check',
  'none',
  'before_start',
] as const
export const bankLineProposal = z.enum(BANK_LINE_PROPOSALS)
export type BankLineProposal = z.infer<typeof bankLineProposal>

/**
 * What a person made of a line. PR 1 stores the first three; `bank_item` and `journal` come with
 * Not buyer money (PR 2, migration 0134).
 */
export const BANK_LINE_MATCHES = [
  'receipt_linked',
  'settlement_linked',
  'receipt_recorded',
  'bank_item',
  'journal',
] as const
export const bankLineMatch = z.enum(BANK_LINE_MATCHES)
export type BankLineMatch = z.infer<typeof bankLineMatch>

/** **Record bank item**'s three templates (spec line 172), by direction (PR 2). */
export const BANK_ITEM_KINDS = ['bank_charges', 'interest_received', 'wht_deducted'] as const
export const bankItemKind = z.enum(BANK_ITEM_KINDS)
export type BankItemKind = z.infer<typeof bankItemKind>

/** The matching page's tabs. */
export const STATEMENT_TABS = ['exact', 'check', 'unmatched', 'debits', 'done'] as const
export const statementTab = z.enum(STATEMENT_TABS)
export type StatementTab = z.infer<typeof statementTab>

// Product rules, not the law's or the bank's (plan "Sources"): each named once.
/** Rule (1): an existing receipt within this many days of the line. */
export const ALREADY_RECORDED_DAYS = 3
/** Rule (2): a Paystack settlement within this many days of the line. */
export const SETTLEMENT_MATCH_DAYS = 2
/** **Confirm all exact matches** sends this many lines a call. */
export const CONFIRM_BATCH = 25
/** **Undo import** this many days after Import, while nothing on it is matched. */
export const STATEMENT_UNDO_DAYS = 7
/** Lines per statement file (decision 0033's limit). */
export const MAX_STATEMENT_ROWS = MAX_IMPORT_ROWS
/** Candidates a line names at most (two or more receipts make it a Check). */
export const MAX_CANDIDATES = 5

const amount = z.string().regex(/^\d{1,14}\.\d{2}$/)
const signedAmount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)
const count = z.number().int().min(0)
const at = z.iso.datetime()

const fileText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !hasHiddenCharacters(v), { message: HIDDEN_CHARACTERS_MESSAGE })

export const statementField = z.enum(STATEMENT_FIELDS)
export const statementStyle = z.enum(STATEMENT_STYLES)

/** Field → column letter, as the map step chose (the mapping rule is the service's). */
export const statementMapping = z.partialRecord(statementField, columnLetter)
export type StatementMapping = z.infer<typeof statementMapping>

/** Field → the heading text in that column, remembered per bank account. */
export const statementHeadings = z.partialRecord(statementField, fileText(100))

/** `collection_accounts.statement_mapping`: the headings last used, and the amount style. */
export const savedStatementMapping = z.object({
  headings: statementHeadings,
  style: statementStyle,
})
export type SavedStatementMapping = z.infer<typeof savedStatementMapping>

export const startStatementInput = z.strictObject({
  collectionAccountId: id,
  fileName: fileText(200).pipe(z.string().min(1)),
  fileBytes: z
    .number()
    .int()
    .min(1)
    .max(MAX_IMPORT_FILE_BYTES, { message: 'Choose a file of 10 MB or less.' }),
  fileSha256: z.string().regex(/^[0-9a-f]{64}$/),
  sheetName: fileText(100).nullish(),
  headerRow: z.number().int().min(1).max(1_000_000),
  mapping: statementMapping,
  headings: statementHeadings,
  /** As the browser counted them; the 5,000 limit is the service's (BAD_REQUEST `too_many_rows`). */
  rowCount: z.number().int().min(1).max(1_000_000),
})
export type StartStatementInput = z.input<typeof startStatementInput>

/** No NUL: Postgres text can't hold it. */
const cell = (max: number) =>
  z
    .string()
    .max(max)
    .refine((v) => !v.includes('\u0000'), { message: 'Remove the NUL character from this cell' })

const statementCells = z.strictObject(
  Object.fromEntries(
    STATEMENT_FIELDS.map((f) => [f, cell(STATEMENT_CELL_LIMITS[f]).optional()]),
  ) as { [K in StatementField]: z.ZodOptional<ReturnType<typeof cell>> },
)

export const addStatementRowsInput = z.strictObject({
  jobId: id,
  rows: z
    .array(
      z.strictObject({ rowNumber: z.number().int().min(1).max(1_000_000), cells: statementCells }),
    )
    .min(1)
    .max(IMPORT_BATCH_ROWS)
    .refine((v) => new Set(v.map((r) => r.rowNumber)).size === v.length, {
      message: 'Send each row once',
    }),
})

export const statementJobInput = z.strictObject({ jobId: id })

/** A row that can't be read: the person may only skip it (a bank's figure is evidence). */
export const statementProblem = z.object({
  rowNumber: z.number().int().min(1),
  code: z.string(),
  message: z.string(),
  skipped: z.boolean(),
})
export type StatementProblem = z.infer<typeof statementProblem>

export const statementPreview = z.object({
  /** Lines Import would keep (not already imported, not skipped). */
  lines: count,
  /** Lines already stored on this account from an earlier file ("12 lines already imported"). */
  alreadyImported: count,
  /** Every line is in already: the statement they're on, for **Open statement**. */
  alreadyIn: id.nullable(),
  /** Rows with no amount (opening, totals, footers), left out. */
  leftOut: count,
  /** Rows that can't be read, skipped or not (up to 200, file order). */
  needsFix: z.array(statementProblem).max(200),
  /** Rows that can't be read and aren't skipped yet: Import waits for them. */
  blocking: count,
  periodFrom: isoDate.nullable(),
  periodTo: isoDate.nullable(),
  /** From the balance column; null without one (Import then needs it typed). */
  closingBalance: signedAmount.nullable(),
  openingBalance: signedAmount.nullable(),
  /** The previous statement on the account, when this one doesn't start where it ended. */
  continuity: z
    .object({ lastClosing: signedAmount, lastPeriodTo: isoDate, opening: signedAmount })
    .nullable(),
  credits: z.object({ count, total: amount }),
  debits: z.object({ count, total: amount }),
  /** Rows received so far, of `rowCount` declared at start. */
  received: count,
  rowCount: z.number().int().min(1),
  account: z.object({ id, label: z.string(), currency, companyName: z.string() }),
})
export type StatementPreview = z.infer<typeof statementPreview>

export const skipStatementRowInput = z.strictObject({
  jobId: id,
  rowNumber: z.number().int().min(1),
  skip: z.boolean(),
})

export const importStatementInput = z.strictObject({
  jobId: id,
  /** On or after the last line, up to Lagos today (BAD_REQUEST `period_to_invalid`). */
  periodTo: isoDate,
  /**
   * Typed when there is no balance column (BAD_REQUEST `closing_needed`); null otherwise. Up to
   * 12 whole digits, what the column holds.
   */
  closingBalance: z
    .string()
    .regex(/^-?\d{1,12}\.\d{2}$/, {
      message: 'Enter a balance of up to 12 digits before the point',
    })
    .nullable(),
})
export const importStatementOutput = z.object({ statementId: id })

export const statementIdInput = z.strictObject({ statementId: id })
export const undoStatementOutput = z.object({ undone: z.literal(true) })

export const statementAccount = z.object({
  id,
  /** "Wema ··6789". */
  label: z.string(),
  currency,
  company: z.object({ id, name: z.string() }),
})
export type StatementAccount = z.infer<typeof statementAccount>

export const statementRow = z.object({
  id,
  account: statementAccount,
  periodFrom: isoDate,
  periodTo: isoDate,
  lines: z.number().int().min(1),
  /** Already imported lines the file carried (skipped). */
  leftOut: count,
  credits: amount,
  debits: amount,
  openingBalance: signedAmount.nullable(),
  closingBalance: signedAmount,
  fileName: z.string(),
  importedBy: z.string(),
  importedAt: at,
  undoUntil: at,
  /** Within 7 days, nothing matched, and the viewer may import. */
  canUndo: z.boolean(),
  /** Unmatched credits (not before the start), the queue's share. */
  toMatch: count,
})
export type StatementRow = z.infer<typeof statementRow>
export const statementList = paginated(statementRow)

export const listStatementsInput = paginationInput.extend({ collectionAccountId: id })

/** The statement's closing balance against the ledger on its last day (plan §2 rule 13). */
export const balanceCheck = z.discriminatedUnion('state', [
  z.object({
    state: z.enum(['agrees', 'differs']),
    currency,
    statement: signedAmount,
    ledger: signedAmount,
    /** Statement less ledger less `moved`: nil when they agree. */
    difference: signedAmount,
    /**
     * Lines on or before the statement's last day whose posting the books date after it (a locked
     * month's first open day, or a clearing journal dated later): signed, in the currency, with
     * the earliest day they're posted on ("₦50.00 dated 1 Jan 2027 because Dec 2026 is locked").
     */
    moved: z.object({ count, total: signedAmount, on: isoDate.nullable() }),
    /** Unmatched credits on the statement (not before the start). */
    toMatch: z.object({ count, total: amount }),
    /** Debits nothing explains yet (bank items, PR 2). */
    debitsOpen: z.object({ count, total: amount }),
  }),
  /** Without Accounting, or before the books start: "The books for … haven't started yet". */
  z.object({ state: z.literal('unavailable'), words: z.string() }),
])
export type BalanceCheck = z.infer<typeof balanceCheck>

export const statementDetail = z.object({
  statement: statementRow,
  balanceCheck,
  counts: z.object(
    Object.fromEntries(STATEMENT_TABS.map((t) => [t, count])) as Record<StatementTab, typeof count>,
  ),
  /** The bulk button: naira lines only, unmatched, `already_recorded`, `settlement` or `exact`. */
  exact: z.object({ count, total: amount }),
  continuity: z
    .object({ lastClosing: signedAmount, lastPeriodTo: isoDate, opening: signedAmount })
    .nullable(),
})
export type StatementDetail = z.infer<typeof statementDetail>

export const statementGetInput = z.strictObject({ id })

export const lineCandidate = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('receipt'),
    id,
    number: z.string(),
    receivedOn: isoDate,
    buyerName: z.string(),
  }),
  z.object({
    kind: z.literal('settlement'),
    id,
    settledOn: isoDate,
    paid: amount,
    /** "Access ··1234" when Paystack posted it to another of the company's accounts (2b). */
    otherAccount: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('sale'),
    id,
    number: z.string(),
    buyerName: z.string(),
    unitNumber: z.string(),
    /** "instalment 4", "3 instalments due"; null when the amount fits nothing due. */
    covers: z.string().nullable(),
  }),
])
export type LineCandidate = z.infer<typeof lineCandidate>

const byAt = z.object({ by: z.string(), at })

export const statementLineRow = z.object({
  id,
  statementId: id,
  lineOn: isoDate,
  narration: z.string(),
  reference: z.string().nullable(),
  direction: bankLineDirection,
  amount,
  currency,
  balance: signedAmount.nullable(),
  proposal: bankLineProposal,
  /** "Already recorded · RCT-0031", "Exact · SUB-0142 · instalment 4", the Check's reason. */
  proposalWords: z.string(),
  candidates: z.array(lineCandidate).max(MAX_CANDIDATES),
  /** Sent back on Confirm: a line whose proposal changed meanwhile is skipped. */
  digest: z.string(),
  match: bankLineMatch.nullable(),
  /** "Recorded as RCT-0044 by Aisha Bello", "RCT-0031 was reversed · Recalled by the bank". */
  matchWords: z.string().nullable(),
  matched: byAt
    .extend({
      receipt: z.object({ id, number: z.string() }).nullable(),
      settlement: z.object({ id, settledOn: isoDate }).nullable(),
      /** The bank item's or clearing journal's entry (PR 2). */
      entry: z.object({ id, number: z.string() }).nullable(),
    })
    .nullable(),
  /** The live journal that would clear it (a draft, or waiting for approval; PR 2). */
  clearing: z.object({ draftId: id, waiting: z.boolean(), by: z.string() }).nullable(),
  left: byAt.extend({ note: z.string() }).nullable(),
  /** The receipt's (or bank item's) day, when it differs from the line's. */
  postedOn: isoDate.nullable(),
  /** "Paid into Wema ··6789 on 28 Oct · dated 1 Nov because October is locked". */
  movedWords: z.string().nullable(),
})
export type StatementLineRow = z.infer<typeof statementLineRow>

export const statementLinesInput = paginationInput.extend({ statementId: id, tab: statementTab })
export const statementLineList = paginated(statementLineRow)

export const latestStatementsInput = z.strictObject({ entityId: id.optional() })
export const latestStatements = z.object({
  items: z.array(
    z.object({
      collectionAccountId: id,
      statementId: id,
      periodTo: isoDate,
      balanceCheck,
    }),
  ),
})
export type LatestStatements = z.infer<typeof latestStatements>

export const recheckOutput = z.object({ changed: count })

export const confirmLinesInput = z.strictObject({
  lineIds: z
    .array(id)
    .min(1)
    .max(CONFIRM_BATCH)
    .refine((v) => new Set(v).size === v.length, { message: 'Send each line once' }),
  /** Each line's `digest` as the page read it. */
  expected: z.record(id, z.string().max(200)),
})
export const confirmLinesOutput = z.object({
  done: z.array(
    z.object({
      lineId: id,
      match: bankLineMatch,
      receipt: z.object({ id, number: z.string() }).nullable(),
    }),
  ),
  skipped: z.array(z.object({ lineId: id, words: z.string() })),
})
export type ConfirmLinesOutput = z.infer<typeof confirmLinesOutput>

export const linkLineInput = z.union([
  z.strictObject({ lineId: id, receiptId: id }),
  z.strictObject({ lineId: id, settlementId: id }),
])

const previewLine = z.object({
  scheduleRowId: id,
  label: z.string(),
  dueOn: isoDate,
  amount,
  leftAfter: amount,
})

export const lineMatchPreviewInput = z.strictObject({
  lineId: id,
  subscriptionId: id,
  fx: receiptFx.nullish(),
})
export const lineMatchPreview = z.object({
  /** The receipt's date: the first open day on or after the line's (rule 8). */
  receivedOn: isoDate,
  /** The bank's day. */
  paidOn: isoDate,
  lines: z.array(previewLine),
  credit: amount,
  /**
   * `cash` for a cash deposit (§13 Q4): the AML cash limits apply. `foreign_transfer` on a
   * foreign-currency account, as Record receipt names it.
   */
  method: z.enum(['bank_transfer', 'foreign_transfer', 'cash']),
  movedWords: z.string().nullable(),
  digest: z.string().min(1).max(20_000),
})
export type LineMatchPreview = z.infer<typeof lineMatchPreview>

export const matchLineInput = z.strictObject({
  lineId: id,
  subscriptionId: id,
  expectedAllocation: z.string().min(1).max(20_000),
  fx: receiptFx.nullish(),
  /** Email the receipt to the buyer, as Record receipt asks (owner: default on). */
  emailReceipt: z.boolean().default(true),
})
/** CONFLICT `possible_duplicate_receipt`'s data: the receipt the line may already be. */
export const possibleDuplicateData = z.object({
  receipt: z.object({ id, number: z.string(), receivedOn: isoDate }),
})
export type PossibleDuplicateData = z.infer<typeof possibleDuplicateData>

export const matchLineOutput = z.object({
  receipt: z.object({ id, number: z.string() }),
  /** "a•••@gmail.com", or null when the buyer has no email. */
  emailTo: z.string().nullable(),
  /** Held for AML review (a cash deposit over the limit): not emailed until cleared. */
  held: z.boolean(),
})
export type MatchLineOutput = z.infer<typeof matchLineOutput>

export const leaveLineInput = z.strictObject({ lineId: id, note: settlementNote })

export const statementQueueInput = paginationInput.extend({
  entityId: id.optional(),
  status: z.enum(['open', 'matched']).default('open'),
})
export const statementQueueRow = statementLineRow.extend({ account: statementAccount })
export type StatementQueueRow = z.infer<typeof statementQueueRow>
/** Oldest first; `naira` is the sum of the naira lines the filters match. */
export const statementQueue = paginated(statementQueueRow).extend({ naira: amount })
export type StatementQueue = z.infer<typeof statementQueue>

/**
 * Three ways to get paid B4: a buyer's transfer notice's suggestions, the company's unmatched
 * statement credits the rules propose for the notice's sale, for its amount and currency. Only a
 * suggestion, never Exact: a person opens the line and matches it.
 */
export const NOTICE_LINES_MAX = 3
export const noticeLinesInput = z.strictObject({ noticeId: id })
export const noticeLines = z.object({ items: z.array(statementQueueRow).max(NOTICE_LINES_MAX) })
export type NoticeLines = z.infer<typeof noticeLines>

// --- Not buyer money (PR 2; decision 0095) ---------------------------------------------------

export const bankItemInput = z.strictObject({
  lineId: id,
  kind: bankItemKind,
  fx: receiptFx.nullish(),
})
export const bankItemOutput = z.object({
  line: statementLineRow,
  entry: z.object({ id, number: z.string() }),
})
export type BankItemOutput = z.infer<typeof bankItemOutput>
