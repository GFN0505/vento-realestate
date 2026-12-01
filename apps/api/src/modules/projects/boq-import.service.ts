import {
  type addBoqImportRowsInput,
  type BoqImportCountsOutput,
  type BoqImportJob,
  type BoqImportRow,
  type BoqSummary,
  type boqImportRowsInput,
  type CheckedBoqRow,
  countBoqImport,
  type fixBoqImportRowInput,
  type fixBoqImportSectionInput,
  hasPermission,
  MAX_BOQ_ITEMS,
  MAX_IMPORT_ROWS,
  mappingProblem,
  type ProjectPhase,
  type startBoqImportInput,
  UNDO_DAYS,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { runQueries } from '@/db/run-queries'
import {
  boqItems,
  importJobRows,
  importJobs,
  materials,
  projectAreas,
  projectPhases,
  projects,
  users,
} from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { formatDate } from '@/lib/format'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit } from '@/modules/audit/audit.service'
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
import { checkJobRows, type StoredFixes } from './boq-import-check'
import { boqSummary, itemCount } from './boq-read'
import { refreshBudgets, refreshProgress } from './budget-writes'
import { insertMaterials } from './materials.service'
import {
  assertWritable,
  loadProject,
  type ProjectRecord,
  projectScope,
  projectTarget,
  readOnlyReason,
} from './project-access'

// Import BoQ (plan §2, §5, decision 0033). The browser reads the file and sends the mapped cells
// as text; the server stages them, checks every row with the shared rules, and writes nothing to
// the BoQ until Import, which runs in one transaction. Undo, within 7 days, removes exactly the
// items the import added (question 12). Every procedure needs `platform.import` as well.

const INSERT_BATCH = 500
const DAY = 86_400_000

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? one : many}`

/** The job's project, writable, locked first (every BoQ write locks the project, then the job). */
async function lockProjectAndJob(tx: DbOrTx, ctx: ServiceContext, jobId: string) {
  const peek = await loadJob(tx, ctx, 'boq', jobId)
  if (!peek.projectId) throw notFound()
  const project = await loadProject(tx, ctx, peek.projectId, { lock: true })
  const job = await loadJob(tx, ctx, 'boq', jobId, { lock: true })
  return { project, job }
}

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

function assertAllArrived(received: number, job: Pick<ImportJob, 'rowCount'>): void {
  if (received < job.rowCount) {
    throw conflict(
      'rows_missing',
      `Only ${received.toLocaleString('en-NG')} of ${plural(job.rowCount, 'row', 'rows')} arrived. Send the file again.`,
    )
  }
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

/** A job the caller may read: their own staged one, or an imported or undone one in scope. */
async function readableJob(db: DbOrTx, ctx: ServiceContext, jobId: string) {
  const job = await loadJob(db, ctx, 'boq', jobId)
  if (job.status === 'discarded') throw notFound()
  if (job.status === 'staged' && job.createdByUserId !== ctx.user.id) throw notFound()
  if (!job.projectId) throw notFound()
  await loadProject(db, ctx, job.projectId)
  return job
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
  return ctx.db.transaction(async (tx) => {
    const job = await loadJob(tx, ctx, 'boq', input.jobId, { lock: true })
    if (job.createdByUserId !== ctx.user.id) throw notFound()
    // Its project in scope, as for every BoQ call.
    if (job.projectId) await loadProject(tx, ctx, job.projectId)
    if (job.status === 'staged') await discardJobs(tx, ctx.organizationId, [job.id], now)
    return { ok: true as const }
  })
}

type Summary = {
  items: number
  materialsCreated: number
  skipped: number
  total: string
  fileTotal: string
  perPhase: { phase: ProjectPhase; items: number; total: string }[]
}

/** The materials the ready rows need: existing ones locked FOR SHARE, new names created. */
async function materialsFor(
  tx: DbOrTx,
  ctx: ServiceContext,
  rows: readonly CheckedBoqRow[],
): Promise<{ ids: Map<string, string>; created: number }> {
  const linked = [
    ...new Set(rows.flatMap((r) => (r.material && 'id' in r.material ? [r.material.id] : []))),
  ].sort()
  if (linked.length > 0) {
    // FOR SHARE: their unit and archive state hold until these items commit.
    const live = await tx
      .select({ id: materials.id })
      .from(materials)
      .where(
        and(
          eq(materials.organizationId, ctx.organizationId),
          inArray(materials.id, linked),
          isNull(materials.archivedAt),
        ),
      )
      .orderBy(asc(materials.id))
      .for('share')
    if (live.length !== linked.length) {
      throw conflict('material_archived', 'A material these rows use was archived. Check again.')
    }
  }
  // The new names, once each (first spelling and unit win, as the preview showed).
  const wanted = new Map<string, { name: string; unit: string }>()
  for (const r of rows) {
    if (!r.material || !('newName' in r.material)) continue
    const key = r.material.newName.toLowerCase()
    if (!wanted.has(key))
      wanted.set(key, { name: r.material.newName, unit: r.values.unit ?? 'item' })
  }
  const ids = new Map<string, string>()
  if (wanted.size === 0) return { ids, created: 0 }
  // Someone may have added some since the preview: link those rather than make a second.
  const existing = await tx
    .select({ id: materials.id, name: materials.name })
    .from(materials)
    .where(
      and(
        eq(materials.organizationId, ctx.organizationId),
        isNull(materials.archivedAt),
        inArray(sql`lower(${materials.name})`, [...wanted.keys()]),
      ),
    )
  for (const m of existing) ids.set(m.name.toLowerCase(), m.id)
  const fresh = [...wanted].filter(([key]) => !ids.has(key)).map(([, m]) => m)
  const made = await insertMaterials(tx, ctx, fresh)
  for (const m of made) ids.set(m.name.toLowerCase(), m.id)
  const created = made.length
  return { ids, created }
}

/**
 * Import (projects.create), one transaction: lock the project and the job, check every row
 * against the project as it is now, create new materials, add the items in file order after each
 * phase's existing ones, refresh the budgets and the stored %, and audit once.
 */
export async function commitBoqImport(
  ctx: ServiceContext,
  input: { jobId: string },
  now: Date = new Date(),
): Promise<{ job: BoqImportJob; summary: BoqSummary }> {
  assertImportAvailable(ctx)
  return ctx.db.transaction(async (tx) => {
    const { project: p, job } = await lockProjectAndJob(tx, ctx, input.jobId)
    assertOwnStaged(job, ctx)
    assertWritable(p)
    assertAllArrived(await receivedRows(tx, job), job)
    const rows = await checkJobRows(tx, ctx, job)
    const toFix = rows.filter((r) => r.status === 'needs_fix')
    if (toFix.some((r) => r.problems.some((x) => x.code === 'phase_not_on_project'))) {
      throw conflict(
        'phase_removed',
        'A phase these rows use was removed from the project. Pick a phase for them.',
      )
    }
    if (toFix.length > 0) {
      throw conflict(
        'rows_need_fixing',
        `${plural(toFix.length, 'row still needs', 'rows still need')} fixing.`,
      )
    }
    const ready = rows.filter((r) => r.kind === 'item' && r.status === 'ready')
    if (ready.length === 0) {
      throw conflict(
        'nothing_to_import',
        "There's nothing to import: every row is skipped. Bring back a row, or cancel.",
      )
    }
    const after = (await itemCount(tx, ctx, p.id)) + ready.length
    if (after > MAX_BOQ_ITEMS) {
      throw conflict(
        'too_many_items',
        `${p.name} would have ${after.toLocaleString('en-NG')} BoQ items. Keep it to ${MAX_BOQ_ITEMS.toLocaleString('en-NG')}.`,
      )
    }
    const { ids, created } = await materialsFor(tx, ctx, ready)
    const phases = await tx
      .select({
        id: projectPhases.id,
        phase: projectPhases.phase,
        last: sql<number>`(select coalesce(max(b.sort_order), 0)::int from boq_items b
          where b.organization_id = ${qualified(projectPhases.organizationId)}
            and b.phase_id = ${qualified(projectPhases.id)})`,
      })
      .from(projectPhases)
      .where(
        and(
          eq(projectPhases.organizationId, ctx.organizationId),
          eq(projectPhases.projectId, p.id),
        ),
      )
    const phaseOf = new Map(phases.map((ph) => [ph.phase, { id: ph.id, next: ph.last }]))
    const values = ready.map((r) => {
      const ph = r.phase ? phaseOf.get(r.phase) : undefined
      if (!ph || !r.values.quantity || !r.values.rate || !r.values.amount || !r.values.unit) {
        throw new Error('a ready row has a phase, unit, quantity, rate and amount')
      }
      ph.next += 1
      const materialId = !r.material
        ? null
        : 'id' in r.material
          ? r.material.id
          : (ids.get(r.material.newName.toLowerCase()) ?? null)
      return {
        organizationId: ctx.organizationId,
        projectId: p.id,
        phaseId: ph.id,
        areaId: r.areaId,
        materialId,
        importJobId: job.id,
        itemRef: r.values.itemRef,
        section: r.values.section,
        description: r.values.description ?? '',
        specification: r.values.specification,
        unit: r.values.unit,
        quantity: r.values.quantity,
        rate: r.values.rate,
        amount: r.values.amount,
        sortOrder: ph.next,
        createdByUserId: ctx.user.id,
      }
    })
    for (let i = 0; i < values.length; i += INSERT_BATCH) {
      await tx.insert(boqItems).values(values.slice(i, i + INSERT_BATCH))
    }
    const touched = [...new Set(values.map((v) => v.phaseId))]
    await refreshBudgets(tx, ctx, p.id, touched)
    await refreshProgress(tx, ctx, p.id)
    const c = countBoqImport(rows)
    const summary: Summary = {
      items: values.length,
      materialsCreated: created,
      skipped: c.skipped,
      total: c.total,
      fileTotal: c.fileTotal,
      perPhase: c.perPhase,
    }
    await tx
      .update(importJobs)
      .set({
        status: 'imported',
        importedAt: now,
        importedByUserId: ctx.user.id,
        undoUntil: new Date(now.getTime() + UNDO_DAYS * DAY),
        summary,
      })
      .where(and(eq(importJobs.organizationId, ctx.organizationId), eq(importJobs.id, job.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.boq.imported',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: {
        entityId: p.entityId,
        jobId: job.id,
        fileName: job.fileName,
        items: values.length,
        materialsCreated: created,
        total: c.total,
      },
    })
    return {
      job: await jobRow(tx, ctx, p, job.id, now),
      summary: await boqSummary(tx, ctx, p.id),
    }
  })
}

const createdBy = alias(users, 'import_created_by')
const importedBy = alias(users, 'import_imported_by')
const undoneBy = alias(users, 'import_undone_by')

function jobQuery(db: DbOrTx) {
  return db
    .select({
      id: importJobs.id,
      fileName: importJobs.fileName,
      status: importJobs.status,
      createdByName: createdBy.name,
      createdAt: importJobs.createdAt,
      importedAt: importJobs.importedAt,
      importedByName: importedBy.name,
      undoneAt: importJobs.undoneAt,
      undoneByName: undoneBy.name,
      undoUntil: importJobs.undoUntil,
      total: sql<string | null>`${importJobs.summary}->>'total'`,
      itemCount: sql<number>`(select count(*)::int from boq_items b
        where b.organization_id = ${qualified(importJobs.organizationId)}
          and b.import_job_id = ${qualified(importJobs.id)})`,
      editedSince: sql<number>`(select count(*)::int from boq_items b
        where b.organization_id = ${qualified(importJobs.organizationId)}
          and b.import_job_id = ${qualified(importJobs.id)} and b.version > 1)`,
    })
    .from(importJobs)
    .innerJoin(createdBy, eq(createdBy.id, importJobs.createdByUserId))
    .leftJoin(importedBy, eq(importedBy.id, importJobs.importedByUserId))
    .leftJoin(undoneBy, eq(undoneBy.id, importJobs.undoneByUserId))
}

type JobRecord = Awaited<ReturnType<typeof jobQuery>>[number]

function toJob(
  r: JobRecord,
  ctx: Pick<ServiceContext, 'member'>,
  p: Pick<ProjectRecord, 'archivedAt' | 'entityArchived'>,
  now: Date,
): BoqImportJob {
  return {
    id: r.id,
    fileName: r.fileName,
    status: r.status,
    createdBy: { name: r.createdByName },
    createdAt: r.createdAt.toISOString(),
    importedAt: r.importedAt?.toISOString() ?? null,
    importedBy: r.importedByName ? { name: r.importedByName } : null,
    undoneAt: r.undoneAt?.toISOString() ?? null,
    undoneBy: r.undoneByName ? { name: r.undoneByName } : null,
    itemCount: r.itemCount,
    total: r.total,
    undoUntil: r.undoUntil?.toISOString() ?? null,
    canUndo:
      r.status === 'imported' &&
      r.undoUntil !== null &&
      now <= r.undoUntil &&
      readOnlyReason(p) === null &&
      hasPermission(ctx.member.permissions, 'projects', 'edit'),
    editedSince: r.editedSince,
  }
}

async function jobRow(
  db: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  id: string,
  now: Date,
): Promise<BoqImportJob> {
  const [row] = await jobQuery(db).where(
    and(eq(importJobs.organizationId, ctx.organizationId), eq(importJobs.id, id)),
  )
  if (!row) throw notFound()
  return toJob(row, ctx, p, now)
}

/** Import history (projects.view): imported and undone ones, and the caller's own staged one. */
export async function listBoqImports(
  ctx: ServiceContext,
  input: { projectId: string; page: number; pageSize: number },
  now: Date = new Date(),
) {
  assertImportAvailable(ctx)
  const p = await loadProject(ctx.db, ctx, input.projectId)
  const where = and(
    eq(importJobs.organizationId, ctx.organizationId),
    eq(importJobs.kind, 'boq'),
    eq(importJobs.projectId, p.id),
    or(
      inArray(importJobs.status, ['imported', 'undone']),
      and(eq(importJobs.status, 'staged'), eq(importJobs.createdByUserId, ctx.user.id)),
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
    eq(importJobs.status, 'staged'),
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
    rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    input,
    count?.n ?? 0,
  )
}

/**
 * Undo (projects.edit), one transaction, within 7 days: removes exactly the items the import
 * added, edited ones included (question 12). Hand-added items, the materials it created and the
 * original budget stay. Slice 4's PO lines will refuse it with their restrict key.
 */
export async function undoBoqImport(
  ctx: ServiceContext,
  input: { jobId: string },
  now: Date = new Date(),
): Promise<{ job: BoqImportJob; summary: BoqSummary }> {
  assertImportAvailable(ctx)
  return ctx.db.transaction(async (tx) => {
    const { project: p, job } = await lockProjectAndJob(tx, ctx, input.jobId)
    if (job.status === 'undone') {
      const on = job.undoneAt ? ` on ${formatDate(job.undoneAt)}` : ''
      throw conflict('already_undone', `This import was undone${on}.`)
    }
    if (job.status !== 'imported' || !job.undoUntil) throw notFound()
    if (now > job.undoUntil) {
      throw conflict('undo_expired', `Undo was available until ${formatDate(job.undoUntil)}.`)
    }
    assertWritable(p)
    const items = await tx
      .select({
        id: boqItems.id,
        phaseId: boqItems.phaseId,
        version: boqItems.version,
        description: boqItems.description,
        quantity: boqItems.quantity,
        rate: boqItems.rate,
        amount: boqItems.amount,
      })
      .from(boqItems)
      .where(and(eq(boqItems.organizationId, ctx.organizationId), eq(boqItems.importJobId, job.id)))
    await tx
      .delete(boqItems)
      .where(and(eq(boqItems.organizationId, ctx.organizationId), eq(boqItems.importJobId, job.id)))
    await refreshBudgets(tx, ctx, p.id, [...new Set(items.map((i) => i.phaseId))])
    await refreshProgress(tx, ctx, p.id)
    await tx
      .update(importJobs)
      .set({ status: 'undone', undoneAt: now, undoneByUserId: ctx.user.id })
      .where(and(eq(importJobs.organizationId, ctx.organizationId), eq(importJobs.id, job.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.boq.import_undone',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: {
        entityId: p.entityId,
        jobId: job.id,
        fileName: job.fileName,
        items: items.length,
        editedSince: items.filter((i) => i.version > 1).length,
        // Exactly what went (security L2): every id, and what the edited ones read before Undo.
        itemIds: items.map((i) => i.id),
        edited: items
          .filter((i) => i.version > 1)
          .map((i) => ({
            id: i.id,
            description: i.description,
            quantity: i.quantity,
            rate: i.rate,
            amount: i.amount,
          })),
      },
    })
    return {
      job: await jobRow(tx, ctx, p, job.id, now),
      summary: await boqSummary(tx, ctx, p.id),
    }
  })
}
