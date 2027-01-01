import {
  Decimal,
  type importStatementInput,
  type SavedStatementMapping,
  STATEMENT_MESSAGES,
  STATEMENT_UNDO_DAYS,
  toMoneyString,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { bankStatements, collectionAccounts, importJobs } from '@/db/schema'
import { badRequest } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { receivedRows } from '@/modules/imports/import-jobs'
import {
  accountInScope,
  assertImportable,
  type JobMapping,
  loadStatementJob,
  lockAccountStatements,
  ownStaged,
} from './access'
import { type ReadLine, readJob } from './check'
import { assertAllArrived, freshOf, storedKeys } from './preview'
import { propose } from './propose'

// **Import** (Finance slice 14 plan §2 rules 1–5, §5 "commit.ts"; decision 0094): one
// transaction under the account's advisory lock (overlapping files never double: the lock plus
// the line key's unique index), then the job FOR UPDATE. Every row is read again; the statement
// and its new lines are written (already stored lines are skipped and counted); the exact rules
// propose for the new lines; the column map is saved on the account as headings; the job is
// imported, with 7 days to Undo. Nothing posts: lines are explained by receipts, links and (PR 2)
// bank items. The audit holds ids, counts and amounts only, never a narration (NDPA).

export const STATEMENT_TARGET = 'bank_statement'

const HOURS = STATEMENT_UNDO_DAYS * 24

const sum = (lines: readonly ReadLine[]) =>
  toMoneyString(lines.reduce((t, l) => t.plus(l.amount), new Decimal(0)))

function closingOf(
  read: Awaited<ReturnType<typeof readJob>>,
  typed: string | null,
  opening: string | null,
): { opening: string | null; closing: string } {
  if (read.balances) return { opening, closing: read.balances.closing }
  if (typed === null) throw badRequest('closing_needed', STATEMENT_MESSAGES.closing_needed)
  return { opening: null, closing: new Decimal(typed).toFixed(2) }
}

async function insertLines(
  tx: Parameters<Parameters<ServiceContext['db']['transaction']>[0]>[0],
  ctx: ServiceContext,
  s: { id: string; entityId: string; accountId: string; currency: string },
  lines: readonly ReadLine[],
): Promise<number> {
  const rows = lines.map((l) => ({
    row_number: l.rowNumber,
    line_on: l.lineOn,
    narration: l.narration,
    reference: l.reference,
    direction: l.direction,
    amount: l.amount,
    balance: l.balance,
    line_key: l.lineKey,
    occurrence: l.occurrence,
  }))
  const r = await tx.execute<{ id: string }>(sql`
    insert into bank_statement_lines (organization_id, entity_id, collection_account_id, currency,
      statement_id, row_number, line_on, narration, reference, direction, amount, balance,
      line_key, occurrence)
    select ${ctx.organizationId}, ${s.entityId}, ${s.accountId}, ${s.currency}, ${s.id},
      v.row_number, v.line_on, v.narration, v.reference, v.direction::bank_line_direction,
      v.amount, v.balance, v.line_key, v.occurrence
    from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as v(row_number int, line_on date,
      narration text, reference text, direction text, amount numeric(14, 2),
      balance numeric(14, 2), line_key char(64), occurrence smallint)
    on conflict (organization_id, collection_account_id, line_key, occurrence) do nothing
    returning id`)
  return r.rows.length
}

export async function importStatement(
  ctx: ServiceContext,
  input: z.output<typeof importStatementInput>,
  today: string,
  now: Date = new Date(),
): Promise<{ statementId: string }> {
  return ctx.db.transaction(async (tx) => {
    // The account first (from the job, unlocked), then its lock, then the job FOR UPDATE.
    const seen = await loadStatementJob(tx, ctx, input.jobId)
    if (!seen.collectionAccountId) throw new Error('a statement job has an account')
    await lockAccountStatements(tx, ctx.organizationId, seen.collectionAccountId)
    const job = await ownStaged(tx, ctx, input.jobId)
    assertAllArrived(await receivedRows(tx, job), job)
    const account = await accountInScope(tx, ctx, job.collectionAccountId, { lock: true })
    assertImportable(account)
    const read = await readJob(tx, job, today)
    if (read.blocking > 0) {
      throw badRequest('rows_unread', STATEMENT_MESSAGES.rows_unread(read.blocking))
    }
    const stored = await storedKeys(tx, ctx.organizationId, account.id, read.lines)
    const { fresh, from: freshFrom, opening: freshOpening } = freshOf(read, stored)
    if (fresh.length === 0) {
      throw badRequest('nothing_new', 'Every line in this file is already imported.')
    }
    const days = read.lines.map((l) => l.lineOn).sort()
    // The statement's period is its own lines'; Period to may be moved later, past the file's.
    const from = freshFrom ?? today
    const last = days.at(-1) ?? today
    if (input.periodTo < last || input.periodTo > today) {
      throw badRequest('period_to_invalid', STATEMENT_MESSAGES.period_to_invalid)
    }
    const { opening, closing } = closingOf(read, input.closingBalance, freshOpening)
    const [statement] = await tx
      .insert(bankStatements)
      .values({
        organizationId: ctx.organizationId,
        entityId: account.entityId,
        collectionAccountId: account.id,
        currency: account.currency,
        importJobId: job.id,
        periodFrom: from,
        periodTo: input.periodTo,
        lines: fresh.length,
        leftOut: read.lines.length - fresh.length,
        credits: sum(fresh.filter((l) => l.direction === 'credit')),
        debits: sum(fresh.filter((l) => l.direction === 'debit')),
        openingBalance: opening,
        closingBalance: closing,
        importedByUserId: ctx.user.id,
      })
      .returning({ id: bankStatements.id })
    if (!statement) throw new Error('statement insert returned nothing')
    const s = {
      id: statement.id,
      entityId: account.entityId,
      accountId: account.id,
      currency: account.currency,
    }
    const inserted = await insertLines(tx, ctx, s, fresh)
    // The lock and the probe agree, so every fresh line is written; anything else is a bug.
    if (inserted !== fresh.length) throw new Error('statement lines changed under the lock')
    const proposed = await propose(tx, ctx.organizationId, statement.id, today)
    const mapping = job.mapping as JobMapping
    const saved: SavedStatementMapping = { headings: mapping.headings, style: mapping.style }
    await tx
      .update(collectionAccounts)
      .set({ statementMapping: saved })
      .where(
        and(
          eq(collectionAccounts.organizationId, ctx.organizationId),
          eq(collectionAccounts.id, account.id),
        ),
      )
    // The staged cells hold narrations (payers' names): the lines keep what's needed, so the
    // rows go now, while the job is still staged (NDPA; the job keeps its summary).
    await tx.execute(sql`delete from import_job_rows
      where organization_id = ${ctx.organizationId} and job_id = ${job.id}`)
    const summary = { statementId: statement.id, lines: fresh.length, leftOut: stored.size }
    await tx
      .update(importJobs)
      .set({
        status: 'imported',
        importedAt: now,
        importedByUserId: ctx.user.id,
        undoUntil: new Date(now.getTime() + HOURS * 3_600_000),
        summary,
        updatedAt: now,
      })
      .where(and(eq(importJobs.organizationId, ctx.organizationId), eq(importJobs.id, job.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.bank_statement.imported',
      actor: actorOf(ctx),
      target: { type: STATEMENT_TARGET, id: statement.id, label: account.label },
      after: { lines: fresh.length, from, to: input.periodTo, closing },
      metadata: {
        entityId: account.entityId,
        collectionAccountId: account.id,
        importJobId: job.id,
        lines: fresh.length,
        alreadyImported: stored.size,
        leftOutRows: read.leftOut,
        proposed,
        currency: account.currency,
        closingBalance: closing,
      },
    })
    return { statementId: statement.id }
  })
}
