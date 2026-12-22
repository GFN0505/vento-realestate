import {
  type addBoqImportRowsInput,
  type BoqImportCountsOutput,
  type BoqImportJob,
  type BoqImportRow,
  type BoqSummary,
  type BoqWaiting,
  type boqImportChangeInput,
  type boqImportRowsInput,
  type CheckedBoqRow,
  countBoqImport,
  type fixBoqImportRowInput,
  type fixBoqImportSectionInput,
  MAX_IMPORT_ROWS,
  mappingProblem,
  type ProjectPhase,
  type startBoqImportInput,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { viewerStanding } from '@/approvals/eligibility'
import { expireOnRead, requestOrRun } from '@/approvals/engine'
import { RAN_AT_ONCE } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { importJobRows, importJobs, materials, projectAreas, projects } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import {
  assertImportAvailable,
  assertOwnStaged,
  assertRoomForImport,
  assertStagedSize,
  discardJobs,
  discardUnused,
  type ImportJob,
  loadJob,
  receivedRows,
  touchJob,
} from '@/modules/imports/import-jobs'
import { ranAs, waitingOf } from './boq.service'
import { boqChangePlugin } from './boq-change.approvals'
import {
  prepareCommit,
  prepareUndo,
  readyRowsHash,
  writeCommit,
  writeUndo,
} from './boq-import-apply'
import { checkJobRows, type StoredFixes } from './boq-import-check'
import {
  assertAllArrived,
  jobQuery,
  jobRow,
  lockProjectAndJob,
  plural,
  toJob,
} from './boq-import-read'
import { assertNotWaiting, assertRoomToAsk, BOQ_SUBJECT } from './boq-pending'
import { boqSummary } from './boq-read'
import { assertWritable, loadProject, projectScope } from './project-access'

// Import BoQ (plan §2, §5, decision 0033). The browser reads the file and sends the mapped cells
// as text; the server stages them, checks every row with the shared rules, and writes nothing to
// the BoQ until Import, which runs in one transaction. Undo, within 7 days, removes exactly the
// items the import added (question 12). Every procedure needs `platform.import` as well.

/** The caller's staged job, locked, on a project in scope. */
async function ownStaged(tx: DbOrTx, ctx: ServiceContext, jobId: string) {
  const job = await loadJob(tx, ctx, 'boq', jobId, { lock: true })
  assertOwnStaged(job, ctx)
  // The project still in scope (a limit can change while a preview is open).
  if (job.projectId) await loadProject(tx, ctx, job.projectId)
  return job
}

async function counts(
  tx: DbOrTx,
  job: Pick<ImportJob, 'id' | 'organizationId' | 'rowCount'>,
  rows: readonly CheckedBoqRow[],
): Promise<BoqImportCountsOutput> {
  return {
    ...countBoqImport(rows),
    received: await receivedRows(tx, job),
    rowCount: job.rowCount,
  }
}

/**
 * Start (projects.create): checks the mapping and size, discards the caller's earlier staged job
 * on this project and any staged job unused for 24 hours, and stages a new one.
 */
export async function startBoqImport(
  ctx: ServiceContext,
  input: z.output<typeof startBoqImportInput>,
  now: Date = new Date(),
): Promise<{ jobId: string }> {
  assertImportAvailable(ctx)
  const problem = mappingProblem(input.mapping)
  if (problem) throw badRequest('mapping_incomplete', problem)
  if (input.rowCount > MAX_IMPORT_ROWS) {
    throw badRequest(
      'too_many_rows',
      `This file has ${input.rowCount.toLocaleString('en-NG')} rows. Import up to ${MAX_IMPORT_ROWS.toLocaleString('en-NG')} at a time.`,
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
        kind: 'boq',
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

/** Add rows (projects.create): up to 500 at a time, idempotent per row number. */
export async function addBoqImportRows(
  ctx: ServiceContext,
  input: z.output<typeof addBoqImportRowsInput>,
  now: Date = new Date(),
): Promise<{ received: number }> {
  assertImportAvailable(ctx)
  return ctx.db.transaction(async (tx) => {
    const job = await ownStaged(tx, ctx, input.jobId)
    await tx
      .insert(importJobRows)
      .values(
        input.rows.map((r) => ({
          organizationId: ctx.organizationId,
          jobId: job.id,
          rowNumber: r.rowNumber,
          cells: r.cells,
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

/** Check (projects.create): every row read again, in order; the preview's counts. */
export async function checkBoqImport(
  ctx: ServiceContext,
  input: { jobId: string },
  now: Date = new Date(),
): Promise<BoqImportCountsOutput> {
  assertImportAvailable(ctx)
  return ctx.db.transaction(async (tx) => {
    const job = await ownStaged(tx, ctx, input.jobId)
    assertAllArrived(await receivedRows(tx, job), job)
    const rows = await checkJobRows(tx, ctx, job)
    await touchJob(tx, job, now)
    return counts(tx, job, rows)
  })
}

/**
 * A job the caller may read: their own staged or waiting one, a waiting one whose request they
 * can see as an approver (read-only, so they see every row they're asked to approve, security
 * M1; the request's `summary.subjectRef` names the job), or an imported or undone one in scope.
 */
async function readableJob(db: DbOrTx, ctx: ServiceContext, jobId: string) {
  const job = await loadJob(db, ctx, 'boq', jobId)
  if (job.status === 'discarded') throw notFound()
  const mine = job.createdByUserId === ctx.user.id
  // Staged, an import is still its creator's alone.
  if (job.status === 'staged' && !mine) throw notFound()
  if (job.status === 'waiting' && !mine && !(await approvesJob(db, ctx, job))) throw notFound()
  if (!job.projectId) throw notFound()
  await loadProject(db, ctx, job.projectId)
  return job
}

/**
 * The viewer is an approver of the request this job waits on, as approvals.get decides who sees
 * it: eligible for its step now (company and project limits included), or decided an earlier one.
 */
async function approvesJob(db: DbOrTx, ctx: ServiceContext, job: ImportJob): Promise<boolean> {
  if (!job.approvalRequestId) return false
  const standing = await viewerStanding(db, ctx.organizationId, job.approvalRequestId, {
    memberId: ctx.member.id,
    userId: ctx.user.id,
  })
  return Boolean(standing && (standing.couldApprove || standing.decided))
}

const materialName = alias(materials, 'row_material')

/** The preview's rows, in file order; `needs_fix` narrows to the ones to fix. */
export async function boqImportRows(
  ctx: ServiceContext,
  input: z.output<typeof boqImportRowsInput>,
): Promise<{ items: BoqImportRow[]; page: number; pageSize: number; total: number }> {
  assertImportAvailable(ctx)
  const job = await readableJob(ctx.db, ctx, input.jobId)
  const where = and(
    eq(importJobRows.organizationId, ctx.organizationId),
    eq(importJobRows.jobId, job.id),
    input.status === 'needs_fix' ? eq(importJobRows.status, 'needs_fix') : undefined,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          rowNumber: importJobRows.rowNumber,
          kind: importJobRows.kind,
          status: importJobRows.status,
          values: importJobRows.values,
          phase: importJobRows.phase,
          materialId: importJobRows.materialId,
          materialName: materialName.name,
          newMaterialName: importJobRows.newMaterialName,
          areaId: importJobRows.areaId,
          areaName: projectAreas.name,
          problems: importJobRows.problems,
          version: importJobRows.version,
        })
        .from(importJobRows)
        .leftJoin(
          materialName,
          and(
            eq(materialName.organizationId, importJobRows.organizationId),
            eq(materialName.id, importJobRows.materialId),
          ),
        )
        .leftJoin(
          projectAreas,
          and(
            eq(projectAreas.organizationId, importJobRows.organizationId),
            eq(projectAreas.id, importJobRows.areaId),
          ),
        )
        .where(where)
        .orderBy(asc(importJobRows.rowNumber))
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(importJobRows).where(where),
  ])
  return toPage(rows.map(toImportRow), input, count?.n ?? 0)
}

const EMPTY_VALUES: BoqImportRow['values'] = {
  description: null,
  specification: null,
  unit: null,
  quantity: null,
  rate: null,
  amount: null,
  fileAmount: null,
  section: null,
  itemRef: null,
  materialName: null,
  areaName: null,
}

function toImportRow(r: {
  rowNumber: number
  kind: BoqImportRow['kind']
  status: BoqImportRow['status']
  values: unknown
  phase: ProjectPhase | null
  materialId: string | null
  materialName: string | null
  newMaterialName: string | null
  areaId: string | null
  areaName: string | null
  problems: unknown
  version: number
}): BoqImportRow {
  return {
    rowNumber: r.rowNumber,
    kind: r.kind,
    status: r.status,
    values: { ...EMPTY_VALUES, ...(r.values as Partial<BoqImportRow['values']>) },
    phase: r.phase,
    material:
      r.materialId && r.materialName
        ? { id: r.materialId, name: r.materialName }
        : r.newMaterialName
          ? { newName: r.newMaterialName }
          : null,
    area: r.areaId && r.areaName ? { id: r.areaId, name: r.areaName } : null,
    problems: r.problems as BoqImportRow['problems'],
    version: r.version,
  }
}

/** Fix one row (projects.create): a typed value, a phase, a material choice, an area, or skip. */
export async function fixBoqImportRow(
  ctx: ServiceContext,
  input: z.output<typeof fixBoqImportRowInput>,
  now: Date = new Date(),
): Promise<{ row: BoqImportRow; counts: BoqImportCountsOutput }> {
  assertImportAvailable(ctx)
  return ctx.db.transaction(async (tx) => {
    const job = await ownStaged(tx, ctx, input.jobId)
    const [row] = await tx
      .select({ fixes: importJobRows.fixes, version: importJobRows.version })
      .from(importJobRows)
      .where(
        and(
          eq(importJobRows.organizationId, ctx.organizationId),
          eq(importJobRows.jobId, job.id),
          eq(importJobRows.rowNumber, input.rowNumber),
        ),
      )
      .for('update')
    if (!row) throw notFound()
    if (row.version !== input.expectedVersion) {
      // Only its creator touches a staged job, so the other change was theirs, in another tab.
      throw conflict(
        'stale',
        'This row changed in another tab a moment ago. Check it, then fix it again.',
      )
    }
    const { description, unit, quantity, rate, ...choices } = input.set
    const was = row.fixes as StoredFixes
    const typed = { description, unit, quantity, rate }
    const next: StoredFixes = {
      ...was,
      ...choices,
      typed: {
        ...was.typed,
        ...Object.fromEntries(Object.entries(typed).filter(([, v]) => v !== undefined)),
      },
    }
    await tx
      .update(importJobRows)
      .set({ fixes: next, version: sql`${importJobRows.version} + 1` })
      .where(
        and(
          eq(importJobRows.organizationId, ctx.organizationId),
          eq(importJobRows.jobId, job.id),
          eq(importJobRows.rowNumber, input.rowNumber),
        ),
      )
    const rows = await checkJobRows(tx, ctx, job)
    await touchJob(tx, job, now)
    return {
      row: await rowByNumber(tx, ctx, job.id, input.rowNumber),
      counts: await counts(tx, job, rows),
    }
  })
}

async function rowByNumber(db: DbOrTx, ctx: ServiceContext, jobId: string, rowNumber: number) {
  const [row] = await db
    .select({
      rowNumber: importJobRows.rowNumber,
      kind: importJobRows.kind,
      status: importJobRows.status,
      values: importJobRows.values,
      phase: importJobRows.phase,
      materialId: importJobRows.materialId,
      materialName: materialName.name,
      newMaterialName: importJobRows.newMaterialName,
      areaId: importJobRows.areaId,
      areaName: projectAreas.name,
      problems: importJobRows.problems,
      version: importJobRows.version,
    })
    .from(importJobRows)
    .leftJoin(
      materialName,
      and(
        eq(materialName.organizationId, importJobRows.organizationId),
        eq(materialName.id, importJobRows.materialId),
      ),
    )
    .leftJoin(
      projectAreas,
      and(
        eq(projectAreas.organizationId, importJobRows.organizationId),
        eq(projectAreas.id, importJobRows.areaId),
      ),
    )
    .where(
      and(
        eq(importJobRows.organizationId, ctx.organizationId),
        eq(importJobRows.jobId, jobId),
        eq(importJobRows.rowNumber, rowNumber),
      ),
    )
  if (!row) throw notFound()
  return toImportRow(row)
}

/** Fix a section (projects.create): one phase for every item under a bill heading. */
export async function fixBoqImportSection(
  ctx: ServiceContext,
  input: z.output<typeof fixBoqImportSectionInput>,
  now: Date = new Date(),
): Promise<BoqImportCountsOutput> {
  assertImportAvailable(ctx)
  return ctx.db.transaction(async (tx) => {
    const job = await ownStaged(tx, ctx, input.jobId)
    await tx
      .update(importJobRows)
      .set({
        fixes: sql`${importJobRows.fixes} || jsonb_build_object('phase', ${input.phase}::text)`,
        version: sql`${importJobRows.version} + 1`,
      })
      .where(
        and(
          eq(importJobRows.organizationId, ctx.organizationId),
          eq(importJobRows.jobId, job.id),
          eq(importJobRows.kind, 'item'),
          sql`${importJobRows.values}->>'section' = ${input.section}`,
        ),
      )
    const rows = await checkJobRows(tx, ctx, job)
    await touchJob(tx, job, now)
    return counts(tx, job, rows)
  })
}

/** Cancel (projects.create): the caller's staged job is discarded. Idempotent. */
export async function discardBoqImport(
  ctx: ServiceContext,
  input: { jobId: string },
  now: Date = new Date(),
): Promise<{ ok: true }> {
  assertImportAvailable(ctx)
  // A request past its 7 days stages its job again first, so it can be cancelled (review 3).
  await expireOnRead(ctx.db, ctx.organizationId)
  return ctx.db.transaction(async (tx) => {
    const job = await loadJob(tx, ctx, 'boq', input.jobId, { lock: true })
    if (job.createdByUserId !== ctx.user.id) throw notFound()
    // Its project in scope, as for every BoQ call.
    if (job.projectId) await loadProject(tx, ctx, job.projectId)
    if (job.status === 'waiting') assertOwnStaged(job, ctx)
    if (job.status === 'staged') await discardJobs(tx, ctx.organizationId, [job.id], now)
    return { ok: true as const }
  })
}

const WAITING_UNDO =
  'Undoing this import is waiting for approval. Cancel the request first, or wait for the decision.'

type ImportOutput = { job: BoqImportJob; summary: BoqSummary; waiting: BoqWaiting | null } & {
  emails: EmailMessage[]
}

/**
 * Import (projects.create), one transaction: lock the project and the job, check every row
 * against the project as it is now, create new materials, add the items in file order after each
 * phase's existing ones, refresh the budgets and the stored %, and audit once. On a baselined
 * project it goes through `projects.boq.change` with the import's total: while it waits the job
 * is `waiting` (its rows frozen, the sweep leaving it alone) and nothing is added.
 */
export async function commitBoqImport(
  ctx: ServiceContext,
  input: z.output<typeof boqImportChangeInput>,
  now: Date = new Date(),
): Promise<ImportOutput> {
  assertImportAvailable(ctx)
  // Before any lock: a request past its 7 days stages its job again, so it can be sent again.
  await expireOnRead(ctx.db, ctx.organizationId)
  return ctx.db.transaction(async (tx) => {
    const { project: p, job } = await lockProjectAndJob(tx, ctx, input.jobId)
    assertOwnStaged(job, ctx)
    assertWritable(p)
    const prepared = await prepareCommit(tx, ctx, p, job, { write: true })
    if (!p.budgetBaselinedAt) {
      const done = await writeCommit(tx, ctx, p, job, prepared, now, RAN_AT_ONCE)
      return { job: done.job, summary: done.summary, waiting: null, emails: [] }
    }
    await assertRoomToAsk(tx, ctx, p.id)
    const outcome = await requestOrRun(tx, ctx, boqChangePlugin, {
      payload: {
        kind: 'import',
        jobId: job.id,
        projectId: p.id,
        total: prepared.counts.total,
        items: prepared.ready.length,
        rowsHash: readyRowsHash(prepared.ready),
      },
      reason: input.reason,
    })
    if (outcome.ran) {
      const done = ranAs(outcome.result, 'import')
      return { job: done.job, summary: done.summary, waiting: null, emails: done.emails }
    }
    await tx
      .update(importJobs)
      .set({ status: 'waiting', approvalRequestId: outcome.requestId, lastApprovalRequestId: null })
      .where(and(eq(importJobs.organizationId, ctx.organizationId), eq(importJobs.id, job.id)))
    return {
      job: await jobRow(tx, ctx, p, job.id, now),
      summary: await boqSummary(tx, ctx, p.id),
      waiting: waitingOf(outcome),
      emails: outcome.emails,
    }
  })
}

/** Import history (projects.view): imported and undone ones, and the caller's own staged one. */
export async function listBoqImports(
  ctx: ServiceContext,
  input: { projectId: string; page: number; pageSize: number },
  now: Date = new Date(),
) {
  assertImportAvailable(ctx)
  // So the history never shows "waiting" for a request that has run out (review 3).
  await expireOnRead(ctx.db, ctx.organizationId)
  const p = await loadProject(ctx.db, ctx, input.projectId)
  const where = and(
    eq(importJobs.organizationId, ctx.organizationId),
    eq(importJobs.kind, 'boq'),
    eq(importJobs.projectId, p.id),
    or(
      inArray(importJobs.status, ['imported', 'undone']),
      and(
        inArray(importJobs.status, ['staged', 'waiting']),
        eq(importJobs.createdByUserId, ctx.user.id),
      ),
    ),
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      jobQuery(ctx.db)
        .where(where)
        .orderBy(desc(importJobs.createdAt), desc(importJobs.id))
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(importJobs).where(where),
  ])
  return toPage(
    rows.map((r) => toJob(r, ctx, p, now)),
    input,
    count?.n ?? 0,
  )
}

/**
 * The caller's own imports still waiting, across the projects in their scope (at most 3 per
 * person): the way out of `too_many_imports` from any project. Newest first.
 */
export async function listWaitingBoqImports(
  ctx: ServiceContext,
  input: { page: number; pageSize: number },
) {
  assertImportAvailable(ctx)
  const where = and(
    eq(importJobs.organizationId, ctx.organizationId),
    eq(importJobs.kind, 'boq'),
    inArray(importJobs.status, ['staged', 'waiting']),
    eq(importJobs.createdByUserId, ctx.user.id),
    projectScope(ctx),
  )
  const scoped = and(
    eq(projects.organizationId, importJobs.organizationId),
    eq(projects.id, importJobs.projectId),
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({
          id: importJobs.id,
          status: importJobs.status,
          fileName: importJobs.fileName,
          createdAt: importJobs.createdAt,
          projectId: projects.id,
          projectName: projects.name,
        })
        .from(importJobs)
        .innerJoin(projects, scoped)
        .where(where)
        .orderBy(desc(importJobs.createdAt), desc(importJobs.id))
        .limit(limit)
        .offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(importJobs)
        .innerJoin(projects, scoped)
        .where(where),
  ])
  return toPage(
    rows.map((r) => ({
      ...r,
      // The where clause keeps only these two.
      status: r.status === 'waiting' ? ('waiting' as const) : ('staged' as const),
      createdAt: r.createdAt.toISOString(),
    })),
    input,
    count?.n ?? 0,
  )
}

/**
 * Undo (projects.edit), one transaction, within 7 days: removes exactly the items the import
 * added, edited ones included (question 12). Hand-added items, the materials it created and the
 * original budget stay. On a baselined project it goes through `projects.boq.change` with what it
 * would remove. Slice 4's PO lines will refuse it with their restrict key.
 */
export async function undoBoqImport(
  ctx: ServiceContext,
  input: z.output<typeof boqImportChangeInput>,
  now: Date = new Date(),
): Promise<ImportOutput> {
  assertImportAvailable(ctx)
  return ctx.db.transaction(async (tx) => {
    const { project: p, job } = await lockProjectAndJob(tx, ctx, input.jobId)
    const { items, total } = await prepareUndo(tx, ctx, p, job, now)
    if (!p.budgetBaselinedAt) {
      const done = await writeUndo(tx, ctx, p, job, items, now, RAN_AT_ONCE)
      return { job: done.job, summary: done.summary, waiting: null, emails: [] }
    }
    await assertNotWaiting(tx, ctx, { type: BOQ_SUBJECT.job, id: job.id }, WAITING_UNDO)
    await assertRoomToAsk(tx, ctx, p.id)
    const outcome = await requestOrRun(tx, ctx, boqChangePlugin, {
      payload: { kind: 'undo', jobId: job.id, projectId: p.id, total, items: items.length },
      reason: input.reason,
    })
    if (outcome.ran) {
      const done = ranAs(outcome.result, 'undo')
      return { job: done.job, summary: done.summary, waiting: null, emails: done.emails }
    }
    return {
      job: await jobRow(tx, ctx, p, job.id, now),
      summary: await boqSummary(tx, ctx, p.id),
      waiting: waitingOf(outcome),
      emails: outcome.emails,
    }
  })
}
