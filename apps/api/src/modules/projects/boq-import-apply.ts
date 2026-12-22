import { createHash } from 'node:crypto'
import {
  type BoqImportJob,
  type BoqSummary,
  type CheckedBoqRow,
  countBoqImport,
  Decimal,
  MAX_BOQ_ITEMS,
  type ProjectPhase,
  sumMoney,
  UNDO_DAYS,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import { approvalMetadata, type ExecuteMeta, type ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { boqItems, importJobs, materials, projectPhases } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { formatDate } from '@/lib/format'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  assertImportAvailable,
  assertOwnStaged,
  type ImportJob,
  receivedRows,
} from '@/modules/imports/import-jobs'
import { assertCanEdit } from './boq-change-apply'
import { checkJobRows } from './boq-import-check'
import { assertAllArrived, jobRow, lockProjectAndJob, plural } from './boq-import-read'
import { boqSummary, itemCount } from './boq-read'
import { refreshBudgets, refreshProgress } from './budget-writes'
import { assertImportNotCosted, importCostedRace } from './costed'
import { insertMaterials } from './materials.service'
import { assertWritable, type ProjectRecord, projectTarget } from './project-access'

// Import and Undo's writes (plan §2, §5, decision 0033), moved out of boq-import.service so they
// run the same way at once and as the `projects.boq.change` approval's execute (decision 0038).
// Import adds every ready row in one transaction; Undo, within 7 days, removes exactly the items
// the import added (question 12).

const INSERT_BATCH = 500
const DAY = 86_400_000
const money = z.string().regex(/^\d{1,12}\.\d{2}$/)

export const importPayload = z.object({
  kind: z.literal('import'),
  jobId: z.uuid(),
  projectId: z.uuid(),
  /** What it adds, as checked when asked: a different total now makes the request out of date. */
  total: money,
  /** Items it adds, for the approver. */
  items: z.number().int().min(0),
  /**
   * sha256 of the ready rows' row number, phase, unit, quantity and rate when asked (security
   * L5): the rows are frozen while it waits, and approval refuses it as stale if they differ.
   */
  rowsHash: z.string().regex(/^[0-9a-f]{64}$/),
})
export type ImportPayload = z.infer<typeof importPayload>

/**
 * The fingerprint of what an import would add: each ready row's number, phase, unit, quantity
 * and rate, in file order. Money moved between phases or lines at the same total changes it.
 */
export function readyRowsHash(ready: readonly CheckedBoqRow[]): string {
  const lines = [...ready]
    .sort((a, b) => a.rowNumber - b.rowNumber)
    .map((r) => [r.rowNumber, r.phase, r.values.unit, r.values.quantity, r.values.rate])
  return createHash('sha256').update(JSON.stringify(lines)).digest('hex')
}

/**
 * Import needs `platform.import` (question 4): approved after the organization lost it, the
 * request is out of date rather than a way round the plan (review 8).
 */
function assertImportStillAvailable(ctx: Pick<ServiceContext, 'features'>): void {
  try {
    assertImportAvailable(ctx)
  } catch {
    throw new StaleError('Excel import is no longer available to the organization')
  }
}

export const undoPayload = z.object({
  kind: z.literal('undo'),
  jobId: z.uuid(),
  projectId: z.uuid(),
  /** What it removes (its items as they were when asked, edits included). */
  total: money,
  /** Items it removes, for the approver. */
  items: z.number().int().min(0),
})
export type UndoPayload = z.infer<typeof undoPayload>

export type JobApplied = ExecuteResult & { job: BoqImportJob; summary: BoqSummary }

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
  return { ids, created: made.length }
}

export type PreparedCommit = {
  rows: CheckedBoqRow[]
  ready: CheckedBoqRow[]
  counts: ReturnType<typeof countBoqImport>
}

/**
 * Every check Import makes before writing, against the project as it is now: every row arrived,
 * none to fix, something to add, room under the item limit. A waiting job's rows are frozen, so
 * they're checked without being stored (`write: false`).
 */
export async function prepareCommit(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  job: ImportJob,
  options: { write: boolean },
): Promise<PreparedCommit> {
  assertAllArrived(await receivedRows(tx, job), job)
  const rows = await checkJobRows(tx, ctx, job, options)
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
  return { rows, ready, counts: countBoqImport(rows) }
}

/**
 * Writes a prepared import: new materials, the items in file order after each phase's existing
 * ones, the budgets and stored %, the job imported, one audit event. Caller holds both locks.
 */
export async function writeCommit(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  job: ImportJob,
  prepared: PreparedCommit,
  now: Date,
  meta: ExecuteMeta,
): Promise<JobApplied> {
  const { ready, counts: c } = prepared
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
      and(eq(projectPhases.organizationId, ctx.organizationId), eq(projectPhases.projectId, p.id)),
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
      ...approvalMetadata(meta),
    },
  })
  return {
    notice: `${plural(values.length, 'item', 'items')} imported`,
    emails: [],
    afterCommit: null,
    job: await jobRow(tx, ctx, p, job.id, now),
    summary: await boqSummary(tx, ctx, p.id),
  }
}

/**
 * Import, as the approval's execute (or at once when no rule applies): the job must still be the
 * maker's, waiting on this very request (or staged when it runs at once), and add what was asked.
 */
export async function applyCommit(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: ImportPayload,
  meta: ExecuteMeta,
  now: Date = new Date(),
): Promise<JobApplied> {
  if (meta.approvalRequestId !== null) assertImportStillAvailable(ctx)
  const { project: p, job } = await lockProjectAndJob(tx, ctx, input.jobId)
  if (p.id !== input.projectId) throw new StaleError('The import is on another project')
  if (meta.approvalRequestId === null) {
    assertOwnStaged(job, ctx)
  } else if (
    job.status !== 'waiting' ||
    job.approvalRequestId !== meta.approvalRequestId ||
    job.createdByUserId !== ctx.user.id
  ) {
    throw new StaleError('The import is no longer waiting on this request')
  }
  assertWritable(p)
  const prepared = await prepareCommit(tx, ctx, p, job, { write: job.status === 'staged' })
  if (!new Decimal(prepared.counts.total).eq(input.total)) {
    throw new StaleError('The import would add a different total now')
  }
  if (readyRowsHash(prepared.ready) !== input.rowsHash) {
    throw new StaleError('The import’s rows changed since it was asked')
  }
  return writeCommit(tx, ctx, p, job, prepared, now, meta)
}

export type UndoItems = { id: string; phaseId: string; version: number } & Record<
  'description' | 'quantity' | 'rate' | 'amount',
  string
>

/**
 * Every check Undo makes before writing (not undone yet, imported, within its 7 days, the project
 * writable), and the items it would remove with their total. Caller holds both locks.
 */
export async function prepareUndo(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  job: ImportJob,
  now: Date,
): Promise<{ items: UndoItems[]; total: string }> {
  if (job.status === 'undone') {
    const on = job.undoneAt ? ` on ${formatDate(job.undoneAt)}` : ''
    throw conflict('already_undone', `This import was undone${on}.`)
  }
  if (job.status !== 'imported' || !job.undoUntil) throw notFound()
  if (now > job.undoUntil) {
    throw conflict('undo_expired', `Undo was available until ${formatDate(job.undoUntil)}.`)
  }
  assertWritable(p)
  // One check over every item, before asking anyone (slice 4; the restrict keys back it up).
  await assertImportNotCosted(tx, ctx.organizationId, job.id)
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
  return { items, total: sumMoney(items.map((i) => i.amount)) }
}

/** Removes exactly the import's items (edited ones too), audits once. Caller holds both locks. */
export async function writeUndo(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  job: ImportJob,
  items: readonly UndoItems[],
  now: Date,
  meta: ExecuteMeta,
): Promise<JobApplied> {
  await tx
    .delete(boqItems)
    .where(and(eq(boqItems.organizationId, ctx.organizationId), eq(boqItems.importJobId, job.id)))
    .catch(importCostedRace)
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
      ...approvalMetadata(meta),
    },
  })
  return {
    notice: 'Import undone',
    emails: [],
    afterCommit: null,
    job: await jobRow(tx, ctx, p, job.id, now),
    summary: await boqSummary(tx, ctx, p.id),
  }
}

/** Undo, as the approval's execute: within its 7 days still, removing what was asked. */
export async function applyUndo(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: UndoPayload,
  meta: ExecuteMeta,
  now: Date = new Date(),
): Promise<JobApplied> {
  assertCanEdit(ctx)
  if (meta.approvalRequestId !== null) assertImportStillAvailable(ctx)
  const { project: p, job } = await lockProjectAndJob(tx, ctx, input.jobId)
  if (p.id !== input.projectId) throw new StaleError('The import is on another project')
  const { items, total } = await prepareUndo(tx, ctx, p, job, now)
  if (!new Decimal(total).eq(input.total)) {
    throw new StaleError('The import’s items changed since Undo was asked')
  }
  return writeUndo(tx, ctx, p, job, items, now, meta)
}
