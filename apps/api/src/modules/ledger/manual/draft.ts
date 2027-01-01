import {
  Decimal,
  DRAFT_DISCARDED_MESSAGE,
  DRAFT_POSTED_MESSAGE,
  DRAFT_SENT_MESSAGE,
  DRAFT_STALE_MESSAGE,
  type discardDraftInput,
  JOURNAL_DATE_IN_FUTURE_MESSAGE,
  type JournalDraft,
  journalBooksNotStartedMessage,
  lagosTodayIso,
  MAX_JOURNAL_LINES,
  MONEY_LIMIT,
  STATEMENT_MESSAGES,
  type saveDraftInput,
  TOTALS_TOO_LARGE_MESSAGE,
  toMoneyString,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { journalDraftLines, journalDrafts } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { booksClosedError, closedFor, holdBooks, readBooks } from '../books'
import { ensureLedgerReady } from '../chart-setup'
import { citeOf, holdCitedRates } from '../fx/hold'
import { type Company, companyInScope } from '../openings/round'
import {
  assertClearable,
  assertClearingDate,
  assertNoOtherClearing,
  clearingLine,
  storedClearingFx,
  storedTarget,
  type Target,
  targetFor,
} from './clears'
import {
  atLine,
  checkJournalLines,
  type JournalLine,
  journalScope,
  linesAccounts,
  type ManualLine,
} from './lines'
import { readDraft } from './read'

// Saving a journal draft (Finance slice 5 plan §5 "Save", owner Q3 and Q8). In one transaction:
// the company in the maker's scope (live), its posting lock (shared), the draft FOR UPDATE at the
// version the person saw (or a new one; the same client key returns the one already made), the
// books FOR SHARE (started; the date today or earlier, after the start and any locked month),
// then every line checked in order and the lines replaced. Anyone with Accounting create in the
// company may change a draft before it is sent. Audited with counts, totals and account codes,
// never memos.

export type DraftCtx = Pick<
  ServiceContext,
  'db' | 'organizationId' | 'member' | 'user' | 'features'
>
export type DraftRecord = typeof journalDrafts.$inferSelect
type SaveInput = z.output<typeof saveDraftInput>

/** The chart and the company's books set up, in their own transaction (as opening balances). */
export async function ledgerReady(ctx: DraftCtx): Promise<void> {
  await ctx.db.transaction((tx) =>
    ensureLedgerReady(tx, { organizationId: ctx.organizationId, ...actorOf(ctx) }),
  )
}

export const draftStale = () => conflict('stale', DRAFT_STALE_MESSAGE)

/** Why a draft that isn't a draft can't change: waiting for approval, posted, or discarded. */
export function notADraft(status: DraftRecord['status']) {
  if (status === 'sent') return conflict('draft_sent', DRAFT_SENT_MESSAGE)
  if (status === 'posted') return conflict('draft_closed', DRAFT_POSTED_MESSAGE)
  return conflict('draft_closed', DRAFT_DISCARDED_MESSAGE)
}

/** The draft, FOR UPDATE, in this organization; null when there is none. */
export async function lockDraft(
  tx: DbOrTx,
  organizationId: string,
  id: string,
): Promise<DraftRecord | null> {
  const [row] = await tx
    .select()
    .from(journalDrafts)
    .where(and(eq(journalDrafts.organizationId, organizationId), eq(journalDrafts.id, id)))
    .for('update')
  return row ?? null
}

/** The company a draft belongs to (unlocked), for the lock order's first lock. */
export async function draftCompanyId(
  tx: DbOrTx,
  organizationId: string,
  id: string,
): Promise<string | null> {
  const [row] = await tx
    .select({ entityId: journalDrafts.entityId })
    .from(journalDrafts)
    .where(and(eq(journalDrafts.organizationId, organizationId), eq(journalDrafts.id, id)))
  return row?.entityId ?? null
}

/** Debits and credits in naira, and debits less credits. */
export function totalsOf(lines: readonly { debit: string; credit: string }[]) {
  const debits = lines.reduce((t, l) => t.plus(l.debit), new Decimal(0))
  const credits = lines.reduce((t, l) => t.plus(l.credit), new Decimal(0))
  return { debits, credits, net: debits.minus(credits) }
}

/** What the audit trail keeps of a draft: never memos. */
const auditShape = (
  d: Pick<DraftRecord, 'entryOn' | 'lineCount' | 'totalDebits'>,
  accounts: string[],
) => ({
  entryOn: d.entryOn,
  lineCount: d.lineCount,
  totalDebits: toMoneyString(d.totalDebits),
  accounts,
})

async function storedCodes(tx: DbOrTx, organizationId: string, draftId: string) {
  const result = await tx.execute<{ code: string }>(sql`
    select a.code from journal_draft_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where l.organization_id = ${organizationId} and l.draft_id = ${draftId}
    order by l.position
  `)
  return result.rows.map((r) => r.code)
}

/** The date refusals: not after today (Lagos), not in a closed part of the books. */
async function checkDate(tx: DbOrTx, organizationId: string, company: Company, entryOn: string) {
  const books = await readBooks(tx, organizationId, company.id)
  if (!books?.startedAt) {
    throw conflict('books_not_started', journalBooksNotStartedMessage(company.name))
  }
  if (entryOn > lagosTodayIso()) {
    throw badRequest('date_in_future', JOURNAL_DATE_IN_FUTURE_MESSAGE, { field: 'date' })
  }
  const closed = closedFor(books, entryOn)
  if (closed) throw atLine(booksClosedError(books, closed, entryOn), null, 'date')
}

export type Saved = { draft: DraftRecord; company: Company; lines: JournalLine[] | null }

/** The draft already made with this client key, in scope; null when there is none. */
async function byClientKey(tx: DbOrTx, organizationId: string, clientKey: string) {
  const [row] = await tx
    .select()
    .from(journalDrafts)
    .where(
      and(eq(journalDrafts.organizationId, organizationId), eq(journalDrafts.clientKey, clientKey)),
    )
  return row ?? null
}

async function writeLines(
  tx: DbOrTx,
  ctx: DraftCtx,
  draft: Pick<DraftRecord, 'id' | 'entityId'>,
  lines: readonly JournalLine[],
) {
  await tx
    .delete(journalDraftLines)
    .where(
      and(
        eq(journalDraftLines.organizationId, ctx.organizationId),
        eq(journalDraftLines.draftId, draft.id),
      ),
    )
  if (lines.length === 0) return
  // The listed rates the lines copy stay put until this commits (decision 0077).
  await holdCitedRates(tx, ctx.organizationId, lines.map(citeOf))
  await tx.insert(journalDraftLines).values(
    lines.map((l) => ({
      organizationId: ctx.organizationId,
      entityId: draft.entityId,
      draftId: draft.id,
      position: l.position,
      accountId: l.accountId,
      debit: l.debit,
      credit: l.credit,
      currency: l.currency,
      currencyAmount: l.currencyAmount,
      fxRate: l.fxRate,
      fxRateSource: l.fxRateSource,
      fxRateDate: l.fxRateDate,
      projectId: l.projectId,
      counterpartyEntityId: l.counterpartyEntityId,
      memo: l.memo,
    })),
  )
}

/**
 * Saves inside the caller's transaction (send saves first). A retried create (same client key,
 * no id) returns the draft already made, locked and unchanged, with `lines: null`: the caller
 * decides what a replay means (save returns it; send never sends stored lines it wasn't given).
 */
export async function saveInTx(tx: DbOrTx, ctx: DraftCtx, input: SaveInput): Promise<Saved> {
  const org = ctx.organizationId
  const company = await companyInScope(tx, ctx, input.entityId)
  await holdBooks(tx, org, company.id)
  let before: DraftRecord | null = null
  if (input.id) {
    before = await lockDraft(tx, org, input.id)
    if (!before || before.entityId !== company.id) throw notFound()
    if (before.status !== 'draft') throw notADraft(before.status)
    if (before.version !== input.version) throw draftStale()
  } else {
    const made = await byClientKey(tx, org, input.clientKey)
    if (made) {
      if (made.entityId !== company.id) throw notFound()
      return { draft: await relock(tx, org, made.id), company, lines: null }
    }
  }
  await checkDate(tx, org, company, input.entryOn)
  const clears = await clearsOf(tx, ctx, company, input, before)
  const typed = clears ? [clears.line, ...input.lines] : input.lines
  if (typed.length > MAX_JOURNAL_LINES) {
    throw badRequest('too_many_lines', `A journal holds up to ${MAX_JOURNAL_LINES} lines`, {
      field: 'account',
    })
  }
  const accounts = await linesAccounts(
    tx,
    org,
    company.id,
    typed.map((l) => l.accountId),
  )
  const scope = await journalScope(tx, ctx, company, input.entryOn)
  const lines = checkJournalLines(accounts, scope, typed)
  const totals = totalsOf(lines)
  if (totals.debits.gt(MONEY_LIMIT) || totals.credits.gt(MONEY_LIMIT)) {
    throw badRequest('amount_too_large', TOTALS_TOO_LARGE_MESSAGE, { field: 'amount' })
  }
  const fields = {
    entryOn: input.entryOn,
    description: input.description,
    reason: input.reason ?? null,
    totalDebits: toMoneyString(totals.debits),
    lineCount: lines.length,
    updatedByUserId: ctx.user.id,
  }
  const beforeCodes = before ? await storedCodes(tx, org, before.id) : []
  const draft = before
    ? await updateDraft(tx, org, before.id, fields)
    : await insertDraft(tx, ctx, company, input.clientKey, fields, clears?.target ?? null)
  if (!draft) {
    const raced = await existing(tx, org, input.clientKey)
    return { draft: await relock(tx, org, raced.id), company, lines: null }
  }
  await writeLines(tx, ctx, draft, lines)
  const codes = lines.map((l) => l.account.code)
  await recordAudit(tx, {
    organizationId: org,
    action: before ? 'finance.journal.draft_saved' : 'finance.journal.drafted',
    actor: actorOf(ctx),
    target: { type: 'journal_draft', id: draft.id, label: draft.description },
    before: before ? auditShape(before, beforeCodes) : null,
    after: auditShape(draft, codes),
    metadata: {
      entityId: company.id,
      ...(clears && { clears: { kind: clears.target.kind, id: clears.target.id } }),
    },
  })
  return { draft, company, lines }
}

type Fields = Pick<
  DraftRecord,
  'entryOn' | 'description' | 'reason' | 'totalDebits' | 'lineCount' | 'updatedByUserId'
>

async function updateDraft(tx: DbOrTx, org: string, id: string, fields: Fields) {
  // Whoever saves joins the editors once (owner Q8: nobody approves a journal they wrote).
  const editor = sql`${fields.updatedByUserId}::uuid`
  const editors = sql`case when ${editor} = any(${journalDrafts.editorUserIds})
    then ${journalDrafts.editorUserIds} else array_append(${journalDrafts.editorUserIds}, ${editor}) end`
  const [row] = await tx
    .update(journalDrafts)
    .set({
      ...fields,
      editorUserIds: editors,
      version: sql`${journalDrafts.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(journalDrafts.organizationId, org), eq(journalDrafts.id, id)))
    .returning()
  if (!row) throw new Error('journal draft vanished under its lock')
  return row
}

/**
 * What the draft clears (slice 14, decision 0095), with its fixed line, or null. The target is
 * the stored one on a saved draft (the same again, or none, in the input), or the input's on a new
 * one; it must be open, in the draft's company, not cleared by another live journal, and dated no
 * earlier than the money came in. Locks the row or line FOR UPDATE (after the draft).
 */
async function clearsOf(
  tx: DbOrTx,
  ctx: DraftCtx,
  company: Company,
  input: SaveInput,
  before: DraftRecord | null,
): Promise<{ target: Target; line: ManualLine } | null> {
  const stored = before ? storedTarget(before) : null
  const asked = input.clears
  if (before && asked && (stored?.kind !== asked.kind || stored.id !== asked.id)) {
    throw badRequest('clears_fixed', STATEMENT_MESSAGES.clears_fixed, { field: 'account' })
  }
  const wanted = stored ?? asked ?? null
  if (!wanted) return null
  const target = await targetFor(tx, ctx, wanted, company.id)
  assertClearable(target)
  await assertNoOtherClearing(tx, ctx.organizationId, wanted, before?.id ?? null)
  assertClearingDate(target, input.entryOn)
  const books = await readBooks(tx, ctx.organizationId, company.id)
  if (!books) throw new Error('journal draft: the books were read a moment ago')
  // A rate typed with the target stands; a later save (no `clears`) keeps the stored one.
  const typed = asked?.kind === 'statement_line' ? asked.fx : undefined
  const fx =
    typed ?? (before ? await storedClearingFx(tx, ctx.organizationId, before.id) : undefined)
  const line = await clearingLine(tx, ctx, target, books, fx)
  return { target, line }
}

/** A new draft, or null when the same client key won a race (then read it back). */
async function insertDraft(
  tx: DbOrTx,
  ctx: DraftCtx,
  company: Company,
  clientKey: string,
  fields: Fields,
  clears: Target | null,
) {
  const [row] = await tx
    .insert(journalDrafts)
    .values({
      organizationId: ctx.organizationId,
      entityId: company.id,
      clientKey,
      createdByUserId: ctx.user.id,
      editorUserIds: [ctx.user.id],
      clearsUnmatchedMoneyId: clears?.kind === 'unmatched' ? clears.id : null,
      clearsStatementLineId: clears?.kind === 'statement_line' ? clears.id : null,
      ...fields,
    })
    .onConflictDoNothing({ target: [journalDrafts.organizationId, journalDrafts.clientKey] })
    .returning()
  return row ?? null
}

/** The draft a replay found, FOR UPDATE, so nothing changes it while the caller decides. */
async function relock(tx: DbOrTx, org: string, id: string): Promise<DraftRecord> {
  const row = await lockDraft(tx, org, id)
  if (!row) throw new Error('journal draft vanished under its client key')
  return row
}

async function existing(tx: DbOrTx, org: string, clientKey: string): Promise<DraftRecord> {
  const row = await byClientKey(tx, org, clientKey)
  if (!row) throw new Error('journal draft client key lost its row')
  return row
}

/**
 * Saves a draft (new, or at `version`). CONFLICT `stale`, `draft_sent`, `draft_closed`,
 * `books_not_started`, `books_locked`, `books_before_start`, the line refusals; BAD_REQUEST
 * `date_in_future` and the line refusals, each with `{ position, field }`.
 */
export async function saveDraft(ctx: DraftCtx, input: SaveInput): Promise<JournalDraft> {
  await ledgerReady(ctx)
  return ctx.db.transaction(async (tx) => {
    const { draft } = await saveInTx(tx, ctx, input)
    return readDraft(tx, ctx, draft.id)
  })
}

/**
 * Discards a draft. Discarding again returns it as it is; CONFLICT `stale`, `draft_sent`,
 * `draft_closed` (posted). NOT_FOUND outside the organization or the maker's companies.
 */
export async function discardDraft(
  ctx: DraftCtx,
  input: z.output<typeof discardDraftInput>,
): Promise<JournalDraft> {
  return ctx.db.transaction(async (tx) => {
    const org = ctx.organizationId
    const entityId = await draftCompanyId(tx, org, input.id)
    if (!entityId) throw notFound()
    const company = await companyInScope(tx, ctx, entityId)
    await holdBooks(tx, org, company.id)
    const draft = await lockDraft(tx, org, input.id)
    if (!draft) throw notFound()
    if (draft.status === 'discarded') return readDraft(tx, ctx, draft.id)
    if (draft.status !== 'draft') throw notADraft(draft.status)
    if (draft.version !== input.version) throw draftStale()
    const [after] = await tx
      .update(journalDrafts)
      .set({
        status: 'discarded',
        discardedAt: sql`now()`,
        discardedByUserId: ctx.user.id,
        version: sql`${journalDrafts.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(journalDrafts.organizationId, org), eq(journalDrafts.id, draft.id)))
      .returning()
    if (!after) throw new Error('journal draft vanished under its lock')
    await recordAudit(tx, {
      organizationId: org,
      action: 'finance.journal.discarded',
      actor: actorOf(ctx),
      target: { type: 'journal_draft', id: draft.id, label: draft.description },
      before: { status: 'draft' },
      after: { status: 'discarded' },
      metadata: { entityId: company.id, lineCount: draft.lineCount },
    })
    return readDraft(tx, ctx, draft.id)
  })
}
