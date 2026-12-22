import {
  hasPermission,
  type listRegisterImportsInput,
  type RegisterImportJob,
  type RegisterSummary,
} from '@vento/shared'
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { importJobs, users } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { assertImportAvailable } from '@/modules/imports/import-jobs'
import { loadProject, type ProjectRecord, readOnlyReason } from '@/modules/projects/project-access'
import { KIND } from './access'

// A project's sales register imports as the history shows them (plan §4 `list`): counts only,
// never a name from the file. Staged ones only to their creator; discarded ones never.

const createdBy = alias(users, 'register_created_by')

function jobQuery(db: DbOrTx) {
  return db
    .select({
      id: importJobs.id,
      fileName: importJobs.fileName,
      status: importJobs.status,
      createdByName: createdBy.name,
      createdAt: importJobs.createdAt,
      importedAt: importJobs.importedAt,
      undoneAt: importJobs.undoneAt,
      undoUntil: importJobs.undoUntil,
      summary: importJobs.summary,
    })
    .from(importJobs)
    .innerJoin(createdBy, eq(createdBy.id, importJobs.createdByUserId))
}

type JobRecord = Awaited<ReturnType<typeof jobQuery>>[number]

/**
 * Undo is offered while it would be allowed: imported, within its 7 days, the project writable,
 * the viewer an Owner or Admin with Sales edit (and Finance edit when it brought paid to date).
 */
function canUndo(
  r: Pick<JobRecord, 'status' | 'undoUntil' | 'summary'>,
  ctx: Pick<ServiceContext, 'member'>,
  p: Pick<ProjectRecord, 'archivedAt' | 'entityArchived'>,
  now: Date,
): boolean {
  const key = ctx.member.roleKey
  const money = ((r.summary as RegisterSummary | null)?.paid.length ?? 0) > 0
  return (
    r.status === 'imported' &&
    r.undoUntil !== null &&
    now <= r.undoUntil &&
    readOnlyReason(p) === null &&
    (key === 'owner' || key === 'admin') &&
    hasPermission(ctx.member.permissions, 'sales', 'edit') &&
    (!money || hasPermission(ctx.member.permissions, 'finance', 'edit'))
  )
}

/** Paid to date is a finance figure: blank to anyone without Finance view (security L2). */
function shownSummary(
  summary: RegisterSummary | null,
  ctx: Pick<ServiceContext, 'member'>,
): RegisterSummary | null {
  if (!summary || hasPermission(ctx.member.permissions, 'finance', 'view')) return summary
  return { ...summary, paid: [] }
}

function toJob(
  r: JobRecord,
  ctx: Pick<ServiceContext, 'member'>,
  p: Pick<ProjectRecord, 'archivedAt' | 'entityArchived'>,
  now: Date,
): RegisterImportJob {
  return {
    id: r.id,
    fileName: r.fileName,
    status: r.status,
    createdBy: { name: r.createdByName },
    createdAt: r.createdAt.toISOString(),
    importedAt: r.importedAt?.toISOString() ?? null,
    undoneAt: r.undoneAt?.toISOString() ?? null,
    undoUntil: r.undoUntil?.toISOString() ?? null,
    summary: shownSummary(r.summary as RegisterSummary | null, ctx),
    canUndo: canUndo(r, ctx, p, now),
  }
}

/** One job as the history shows it. */
export async function registerJobRow(
  db: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  id: string,
  now: Date,
): Promise<RegisterImportJob> {
  const [row] = await jobQuery(db).where(
    and(eq(importJobs.organizationId, ctx.organizationId), eq(importJobs.id, id)),
  )
  if (!row) throw notFound()
  return toJob(row, ctx, p, now)
}

/** Import history (sales.view): imported and undone ones, and the caller's own staged one. */
export async function listRegisterImports(
  ctx: ServiceContext,
  input: z.output<typeof listRegisterImportsInput>,
  now: Date = new Date(),
) {
  assertImportAvailable(ctx)
  const p = await loadProject(ctx.db, ctx, input.projectId)
  const where = and(
    eq(importJobs.organizationId, ctx.organizationId),
    eq(importJobs.kind, KIND),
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
