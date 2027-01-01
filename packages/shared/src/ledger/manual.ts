import { z } from 'zod'
import { JOURNAL_FIELDS } from '../common/errors'
import { money } from '../common/money'
import { currency, id, isoDate, paginated, paginationInput } from '../common/schemas'
import { LEDGER_DIMENSIONS } from './enums'
import { openingFx } from './openings'
import { entryDetail } from './views'

// Manual journals (Finance slice 5 plan §2, §4; decision 0074). A draft belongs to one company
// and has no JE number: it posts, numbered then, only when its *Post a manual journal* approval
// lands. A posted journal is reversed by the same approval with a mirror entry. Amounts are 2-dp
// text in the line's own currency (naira, or a foreign bank account's, with its rate).

export const DRAFT_STATUSES = ['draft', 'sent', 'posted', 'discarded'] as const
export type DraftStatus = (typeof DRAFT_STATUSES)[number]
export const draftStatus = z.enum(DRAFT_STATUSES)

/** A journal holds 2 to 100 lines when sent (plan §2 invariant 8). */
export const MIN_JOURNAL_LINES = 2
export const MAX_JOURNAL_LINES = 100

const at = z.iso.datetime({ offset: true })
const version = z.number().int().min(1)
const count = z.number().int().min(0)
const memo = z
  .string()
  .trim()
  .min(1, { message: 'Leave the memo empty or write something' })
  .max(200, { message: 'Keep the memo under 200 characters' })

/** The approver's note on Send, as every approval takes it. */
export const approvalNote = z
  .string()
  .trim()
  .max(500, { message: 'Keep the note under 500 characters' })

export const journalSide = z.enum(['debit', 'credit'])
export const journalField = z.enum(JOURNAL_FIELDS)

export const manualLineInput = z.strictObject({
  accountId: id,
  side: journalSide,
  /** In the account's currency: naira, or a foreign bank account's own (then `fx` gives naira). */
  amount: money.refine((v) => v !== '0.00', { message: 'Enter an amount above 0' }),
  fx: openingFx.optional(),
  projectId: id.optional(),
  counterpartyEntityId: id.optional(),
  memo: memo.optional(),
})
export type ManualLineInput = z.input<typeof manualLineInput>

const description = z
  .string()
  .trim()
  .min(1, { message: 'Say what the journal is for, like Prepaid site insurance' })
  .max(200, { message: 'Keep the description under 200 characters' })

const reason = z
  .string()
  .trim()
  .min(3, { message: 'Write at least 3 characters' })
  .max(500, { message: 'Keep the reason under 500 characters' })

/**
 * What a journal clears (Finance slice 14, decision 0095: Not buyer money → Clear with a journal):
 * a Paystack row in Unmatched money in, or a bank statement line. The draft then holds one fixed
 * line, first, for the money: Dr suspense (or opening balance equity for money inside the opening
 * balances) for a Paystack row; Dr the bank for money in, Cr it for money out. Set when the draft
 * is made and never changed. A foreign account's line takes `fx`, or the rate offered for the
 * journal's date.
 */
export const journalClears = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('unmatched'), id }),
  z.strictObject({ kind: z.literal('statement_line'), id, fx: openingFx.optional() }),
])
export type JournalClears = z.infer<typeof journalClears>

const draftFields = {
  /** Absent for a new draft; then `clientKey` makes a retried create return the same draft. */
  id: id.optional(),
  clientKey: z.uuid(),
  entityId: id,
  /** The version the person saw; required with `id`. */
  version: version.optional(),
  entryOn: isoDate,
  description,
  /** Needed (at send) when a line is on a control account. */
  reason: reason.optional(),
  /**
   * The person's lines. With `clears` (or on a draft that clears something) the fixed clearing
   * line is added first by the server, so the lines here are the other side only.
   */
  lines: z
    .array(manualLineInput)
    .min(1, { message: 'Add a line' })
    .max(MAX_JOURNAL_LINES, { message: `A journal holds up to ${MAX_JOURNAL_LINES} lines` }),
  /** Only on a new draft, or the draft's own target again. */
  clears: journalClears.optional(),
}

const versionWithId = (v: { id?: string; version?: number }) => !v.id || v.version !== undefined
const versionMessage = { path: ['version'], message: 'Reload the draft and try again' }

export const saveDraftInput = z.strictObject(draftFields).refine(versionWithId, versionMessage)
export type SaveDraftInput = z.input<typeof saveDraftInput>

export const sendDraftInput = z
  .strictObject({ ...draftFields, note: approvalNote.optional() })
  .refine(versionWithId, versionMessage)
export type SendDraftInput = z.input<typeof sendDraftInput>

export const discardDraftInput = z.strictObject({ id, version })
export const draftIdInput = z.strictObject({ id })

export const draftLine = z.object({
  id,
  position: z.number().int().min(1),
  accountId: id,
  code: z.string(),
  accountName: z.string(),
  side: journalSide,
  /** The account's currency. */
  currency,
  /** In `currency`. */
  amount: money,
  fx: openingFx.nullable(),
  /** The naira the line posts. */
  ngn: money,
  projectId: id.nullable(),
  counterpartyEntityId: id.nullable(),
  memo: z.string().nullable(),
  /** A control account (Vento posts it): the journal needs a reason. */
  control: z.boolean(),
  /** What the account requires today. */
  requires: z.array(z.enum(LEDGER_DIMENSIONS)),
  /** The fixed line that clears the draft's target (slice 14): the sheet shows it locked. */
  fixed: z.boolean(),
})
export type DraftLine = z.infer<typeof draftLine>

/** Why Send is off (or what execute would refuse), shown under the line's field. */
export const draftProblem = z.object({
  /** The line, 1-based; null for the journal as a whole. */
  position: z.number().int().min(1).nullable(),
  field: journalField,
  message: z.string(),
})
export type DraftProblem = z.infer<typeof draftProblem>

export const CAME_BACK_KINDS = ['rejected', 'expired', 'cancelled', 'stale'] as const
export type CameBackKind = (typeof CAME_BACK_KINDS)[number]

export const journalDraft = z.object({
  id,
  entityId: id,
  companyName: z.string(),
  status: draftStatus,
  version,
  entryOn: isoDate,
  description: z.string(),
  reason: z.string().nullable(),
  lines: z.array(draftLine),
  totals: z.object({ debits: money, credits: money, difference: money }),
  balanced: z.boolean(),
  problems: z.array(draftProblem),
  /** A line is on a control account: send asks for a reason. */
  needsReason: z.boolean(),
  createdBy: z.string(),
  sentBy: z.string().nullable(),
  sentAt: at.nullable(),
  /** The request it waits on, while sent. */
  waiting: z.object({ requestId: id }).nullable(),
  /** The last request that ended without posting, on a draft. */
  cameBack: z
    .object({
      by: z.string().nullable(),
      note: z.string().nullable(),
      kind: z.enum(CAME_BACK_KINDS),
    })
    .nullable(),
  entry: z.object({ id, number: z.string() }).nullable(),
  /**
   * What it clears (slice 14): the Paystack row or statement line, in words ("Paystack ·
   * ₦150,000.00 · 2 Jan 2027"), and whether it is still open to clear.
   */
  clears: z
    .object({
      kind: z.enum(['unmatched', 'statement_line']),
      id,
      label: z.string(),
      open: z.boolean(),
    })
    .nullable(),
})
export type JournalDraft = z.infer<typeof journalDraft>

export const sendDraftResult = z.object({ draft: journalDraft, notice: z.string() })

/** The Drafts and Waiting for approval chips: newest change first. */
export const listDraftsInput = paginationInput
  .extend({ entityId: id, status: z.enum(['draft', 'sent']).optional() })
  .strict()
export type ListDraftsInput = z.input<typeof listDraftsInput>

export const draftRow = z.object({
  id,
  entryOn: isoDate,
  description: z.string(),
  /** Debits in naira, as the draft stands. */
  totalNgn: money,
  lineCount: count,
  status: z.enum(['draft', 'sent']),
  createdBy: z.string(),
  sentAt: at.nullable(),
  /**
   * A draft whose last request ended without posting: how (Sent back, Expired, Cancelled, or
   * Out of date), who (the rejecter, or the maker who cancelled; null for expiries), their note
   * (the rejection comment, or what went out of date), and when it ended. Null otherwise.
   */
  cameBack: z
    .object({
      kind: z.enum(CAME_BACK_KINDS),
      by: z.string().nullable(),
      note: z.string().nullable(),
      at,
    })
    .nullable(),
})
export type DraftRow = z.infer<typeof draftRow>

export const draftList = paginated(draftRow).extend({
  counts: z.object({ draft: count, sent: count }),
})
export type DraftList = z.infer<typeof draftList>

// Reverse journal (plan §5 "Reverse"): manual entries only, through the same approval.

export const reverseEntryInput = z.strictObject({
  entryId: id,
  on: isoDate,
  reason: z
    .string()
    .trim()
    .min(3, { message: 'Say why it is being reversed' })
    .max(500, { message: 'Keep the reason under 500 characters' }),
  note: approvalNote.optional(),
})
export type ReverseEntryInput = z.input<typeof reverseEntryInput>

/**
 * `entry`: the entry as read after the request committed; null when that read failed, so the
 * maker still sees the notice (the web then reloads the entry).
 */
export const reverseEntryResult = z.object({ notice: z.string(), entry: entryDetail.nullable() })
