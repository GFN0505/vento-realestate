import {
  type addStatementRowsInput,
  MAX_STATEMENT_ROWS,
  type StatementCells,
  type StatementPreview,
  type skipStatementRowInput,
  type startStatementInput,
  statementMappingProblem,
  styleOf,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { importJobRows, importJobs } from '@/db/schema'
import { badRequest, conflict } from '@/lib/errors'
import {
  assertRoomForImport,
  assertStagedSize,
  discardJobs,
  discardUnused,
  receivedRows,
  touchJob,
} from '@/modules/imports/import-jobs'
import {
  accountInScope,
  assertImportable,
  type JobMapping,
  KIND,
  lockAccountStatements,
  ownStaged,
} from './access'
import { readJob } from './check'
import { previewOf } from './preview'

// Staging a bank statement (Finance slice 14 plan §2 rule 1; decision 0033): the browser reads
// the file and sends the mapped cells as text; the server stages them and reads every row itself.
// Nothing reaches a statement table until Import. Cells (narrations name payers) are never logged,
// audited or put in an error (NDPA).

const n = (count: number) => count.toLocaleString('en-NG')

/**
 * Start (finance.create): checks the mapping and the size, discards the caller's earlier staged
 * statement on the account and any staged job unused for 24 hours, and stages a new one.
 */
export async function startStatement(
  ctx: ServiceContext,
  input: z.output<typeof startStatementInput>,
  now: Date = new Date(),
): Promise<{ jobId: string }> {
  const problem = statementMappingProblem(input.mapping)
  if (problem) throw badRequest(problem.code, problem.message)
  if (input.rowCount > MAX_STATEMENT_ROWS) {
    throw badRequest(
      'too_many_rows',
      `This file has ${n(input.rowCount)} rows. Import up to ${n(MAX_STATEMENT_ROWS)} at a time: export the statement by fortnight.`,
    )
  }
  return ctx.db.transaction(async (tx) => {
    const account = await accountInScope(tx, ctx, input.collectionAccountId)
    assertImportable(account)
    // The account's lock, as Import takes it, then jobs: the same order everywhere.
    await lockAccountStatements(tx, ctx.organizationId, account.id)
    await discardUnused(tx, now, ctx.organizationId)
    const earlier = await tx
      .select({ id: importJobs.id })
      .from(importJobs)
      .where(
        and(
          eq(importJobs.organizationId, ctx.organizationId),
          eq(importJobs.kind, KIND),
          eq(importJobs.collectionAccountId, account.id),
          eq(importJobs.status, 'staged'),
          eq(importJobs.createdByUserId, ctx.user.id),
        ),
      )
      .for('update')
    await discardJobs(
      tx,
      ctx.organizationId,
      earlier.map((e) => e.id),
      now,
    )
    await assertRoomForImport(tx, ctx)
    const mapping: JobMapping = {
      columns: input.mapping,
      // Only the headings of mapped fields are remembered.
      headings: Object.fromEntries(
        Object.entries(input.headings).filter(([f]) => f in input.mapping),
      ),
      style: styleOf(input.mapping),
    }
    const [job] = await tx
      .insert(importJobs)
      .values({
        organizationId: ctx.organizationId,
        kind: KIND,
        entityId: account.entityId,
        collectionAccountId: account.id,
        fileName: input.fileName,
        fileBytes: input.fileBytes,
        fileSha256: input.fileSha256,
        sheetName: input.sheetName ?? null,
        headerRow: input.headerRow,
        mapping,
        rowCount: input.rowCount,
        createdByUserId: ctx.user.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: importJobs.id })
    if (!job) throw new Error('import job insert failed')
    return { jobId: job.id }
  })
}

/** Only the cells of fields the job mapped reach the check and Import. */
function mappedCells(mapping: JobMapping) {
  const fields = new Set(Object.keys(mapping.columns))
  return (cells: StatementCells): StatementCells =>
    Object.fromEntries(Object.entries(cells).filter(([field]) => fields.has(field)))
}

/** Add rows (finance.create): up to 500 at a time, idempotent per row number. */
export async function addStatementRows(
  ctx: ServiceContext,
  input: z.output<typeof addStatementRowsInput>,
  now: Date = new Date(),
): Promise<{ received: number }> {
  return ctx.db.transaction(async (tx) => {
    const job = await ownStaged(tx, ctx, input.jobId)
    const mapped = mappedCells(job.mapping as JobMapping)
    await tx
      .insert(importJobRows)
      .values(
        input.rows.map((r) => ({
          organizationId: ctx.organizationId,
          jobId: job.id,
          rowNumber: r.rowNumber,
          cells: mapped(r.cells),
        })),
      )
      // A replayed batch (a retry on a weak network) replaces what it sent before.
      .onConflictDoUpdate({
        target: [importJobRows.jobId, importJobRows.rowNumber],
        set: {
          cells: sql`excluded.cells`,
          status: sql`'needs_fix'::import_row_status`,
          version: sql`${importJobRows.version} + 1`,
        },
      })
    const received = await receivedRows(tx, job)
    if (received > job.rowCount) {
      throw badRequest(
        'too_many_rows',
        `This import was started for ${n(job.rowCount)} rows; more arrived. Start again from the file.`,
      )
    }
    await assertStagedSize(tx, job)
    await touchJob(tx, job, now)
    return { received }
  })
}

/**
 * Skip (or un-skip) one row that can't be read (finance.create): a bank's figure is evidence, so
 * a row is never edited, and only a row that can't be read (or breaks the balance) is skipped.
 */
export async function skipStatementRow(
  ctx: ServiceContext,
  input: z.output<typeof skipStatementRowInput>,
  today: string,
  now: Date = new Date(),
): Promise<StatementPreview> {
  return ctx.db.transaction(async (tx) => {
    const job = await ownStaged(tx, ctx, input.jobId)
    const before = await readJob(tx, job, today)
    if (!before.problems.some((p) => p.rowNumber === input.rowNumber)) {
      throw conflict(
        'rows_missing',
        `Row ${input.rowNumber} can be read, so it's imported as it is.`,
      )
    }
    await tx
      .update(importJobRows)
      .set({
        status: input.skip ? 'skipped' : 'needs_fix',
        version: sql`${importJobRows.version} + 1`,
      })
      .where(
        and(
          eq(importJobRows.organizationId, ctx.organizationId),
          eq(importJobRows.jobId, job.id),
          eq(importJobRows.rowNumber, input.rowNumber),
        ),
      )
    await touchJob(tx, job, now)
    return previewOf(tx, ctx, job, await readJob(tx, job, today))
  })
}
