import {
  type addRegisterRowsInput,
  MAX_REGISTER_ROWS,
  type RegisterCells,
  type RegisterCountsOutput,
  type RegisterMapping,
  registerMappingProblem,
  type startRegisterImportInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { importJobRows, importJobs } from '@/db/schema'
import { badRequest, notFound } from '@/lib/errors'
import {
  assertImportAvailable,
  assertRoomForImport,
  assertStagedSize,
  discardJobs,
  discardUnused,
  receivedRows,
  touchJob,
} from '@/modules/imports/import-jobs'
import { assertWritable, loadProject } from '@/modules/projects/project-access'
import {
  assertAllArrived,
  assertOwnerOrAdmin,
  atOf,
  KIND,
  loadRegisterJob,
  ownStaged,
  paidAllowed,
  plural,
} from './access'
import { checkJobRows, countsOf } from './check'

// Staging a sales register (plan §4, §5; decision 0033): the browser reads the file and sends the
// mapped cells as text; the server stages them and checks every row itself. Nothing reaches a
// sales table until Import. Cells are never logged or put in an error (NDPA).

/**
 * Start (sales.create, Owner or Admin): checks the mapping, the rights to bring paid to date and
 * the size, discards the caller's earlier staged register on this project and any staged job
 * unused for 24 hours, and stages a new one.
 */
export async function startRegisterImport(
  ctx: ServiceContext,
  input: z.output<typeof startRegisterImportInput>,
  now: Date = new Date(),
): Promise<{ jobId: string }> {
  assertImportAvailable(ctx)
  assertOwnerOrAdmin(ctx)
  const problem = registerMappingProblem(input.mapping, { paidAllowed: paidAllowed(ctx) })
  if (problem) throw badRequest(problem.code, problem.message)
  if (input.rowCount > MAX_REGISTER_ROWS) {
    throw badRequest(
      'too_many_rows',
      `This file has ${input.rowCount.toLocaleString('en-NG')} rows. Import up to ${MAX_REGISTER_ROWS.toLocaleString('en-NG')} at a time.`,
    )
  }
  return ctx.db.transaction(async (tx) => {
    // The project first, as Import and Undo lock it, then jobs: the same order everywhere.
    const p = await loadProject(tx, ctx, input.projectId, { lock: true })
    assertWritable(p)
    await discardUnused(tx, now, ctx.organizationId)
    const earlier = await tx
      .select({ id: importJobs.id })
      .from(importJobs)
      .where(
        and(
          eq(importJobs.organizationId, ctx.organizationId),
          eq(importJobs.kind, KIND),
          eq(importJobs.projectId, p.id),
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
    const [job] = await tx
      .insert(importJobs)
      .values({
        organizationId: ctx.organizationId,
        kind: KIND,
        projectId: p.id,
        fileName: input.fileName,
        fileBytes: input.fileBytes,
        fileSha256: input.fileSha256,
        sheetName: input.sheetName ?? null,
        headerRow: input.headerRow,
        mapping: input.mapping,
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

/** Add rows (sales.create, Owner or Admin): up to 500 at a time, idempotent per row number. */
/**
 * Keeps only the cells of fields the job mapped: the mapping is what start checked (paid to date
 * needs Finance), so a cell of a field it didn't map must never reach the check or Import.
 */
function mappedCells(mapping: RegisterMapping) {
  const fields = new Set(Object.keys(mapping))
  return (cells: RegisterCells): RegisterCells =>
    Object.fromEntries(Object.entries(cells).filter(([field]) => fields.has(field)))
}

export async function addRegisterRows(
  ctx: ServiceContext,
  input: z.output<typeof addRegisterRowsInput>,
  now: Date = new Date(),
): Promise<{ received: number }> {
  assertImportAvailable(ctx)
  assertOwnerOrAdmin(ctx)
  return ctx.db.transaction(async (tx) => {
    const job = await ownStaged(tx, ctx, input.jobId)
    const mapped = mappedCells(job.mapping as RegisterMapping)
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
          fixes: sql`'{}'::jsonb`,
          version: sql`${importJobRows.version} + 1`,
        },
      })
    const received = await receivedRows(tx, job)
    if (received > job.rowCount) {
      throw badRequest(
        'too_many_rows',
        `This import was started for ${plural(job.rowCount, 'row', 'rows')}; more arrived. Start again from the file.`,
      )
    }
    // The batch that takes the job past 8 MB is refused (the transaction undoes it).
    await assertStagedSize(tx, job)
    await touchJob(tx, job, now)
    return { received }
  })
}

/** Check (sales.create, Owner or Admin): every row read again, in order; the preview's counts. */
export async function checkRegisterImport(
  ctx: ServiceContext,
  input: { jobId: string },
  now: Date = new Date(),
): Promise<RegisterCountsOutput> {
  assertImportAvailable(ctx)
  assertOwnerOrAdmin(ctx)
  return ctx.db.transaction(async (tx) => {
    const job = await ownStaged(tx, ctx, input.jobId)
    assertAllArrived(await receivedRows(tx, job), job)
    const { checked } = await checkJobRows(tx, ctx, job, atOf(now, job))
    await touchJob(tx, job, now)
    return countsOf(tx, job, checked)
  })
}

/** Cancel (sales.create, Owner or Admin): the caller's staged register is discarded. Idempotent. */
export async function discardRegisterImport(
  ctx: ServiceContext,
  input: { jobId: string },
  now: Date = new Date(),
): Promise<{ ok: true }> {
  assertImportAvailable(ctx)
  assertOwnerOrAdmin(ctx)
  return ctx.db.transaction(async (tx) => {
    const job = await loadRegisterJob(tx, ctx, input.jobId, { lock: true })
    if (job.createdByUserId !== ctx.user.id) throw notFound()
    if (job.status === 'staged') await discardJobs(tx, ctx.organizationId, [job.id], now)
    return { ok: true as const }
  })
}
