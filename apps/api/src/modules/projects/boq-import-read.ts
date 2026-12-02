import { type BoqImportJob, hasPermission } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { importJobs, users } from '@/db/schema'
import { conflict, notFound } from '@/lib/errors'
import { type ImportJob, loadJob } from '@/modules/imports/import-jobs'
import { loadProject, type ProjectRecord, readOnlyReason } from './project-access'

// How a BoQ import job reads, and the locks Import and Undo take (decision 0033), shared by the
// import service and the writes that also run as the `projects.boq.change` approval's execute.

export const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? one : many}`

/** The job's project, writable, locked first (every BoQ write locks the project, then the job). */
export async function lockProjectAndJob(tx: DbOrTx, ctx: ServiceContext, jobId: string) {
  const peek = await loadJob(tx, ctx, 'boq', jobId)
  if (!peek.projectId) throw notFound()
  const project = await loadProject(tx, ctx, peek.projectId, { lock: true })
  const job = await loadJob(tx, ctx, 'boq', jobId, { lock: true })
  return { project, job }
}

export function assertAllArrived(received: number, job: Pick<ImportJob, 'rowCount'>): void {
  if (received < job.rowCount) {
    throw conflict(
      'rows_missing',
      `Only ${received.toLocaleString('en-NG')} of ${plural(job.rowCount, 'row', 'rows')} arrived. Send the file again.`,
    )
  }
}

const createdBy = alias(users, 'import_created_by')
const importedBy = alias(users, 'import_imported_by')
const undoneBy = alias(users, 'import_undone_by')

export function jobQuery(db: DbOrTx) {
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
      approvalRequestId: importJobs.approvalRequestId,
      createdByUserId: importJobs.createdByUserId,
      // What the request it waits on (or last waited on, once staged again) asks to add.
      requested: sql<{ items: number; total: string } | null>`(
        select json_build_object('items', (q.payload->>'items')::int, 'total', q.payload->>'total')
        from approval_requests q
        where q.organization_id = ${qualified(importJobs.organizationId)}
          and q.payload->>'kind' = 'import'
          and q.id = case ${qualified(importJobs.status)}::text
            when 'waiting' then ${qualified(importJobs.approvalRequestId)}
            when 'staged' then ${qualified(importJobs.lastApprovalRequestId)} end)`,
      // The request it last waited on that ended without running, with the rejecting decision.
      lastRequest: sql<LastRequestRow | null>`(
        select json_build_object('id', r.id, 'status', r.status, 'endedReason', r.ended_reason,
          'makerName', r.maker_name, 'at', r.decided_at, 'deciderName', d.member_name,
          'comment', d.comment)
        from approval_requests r
        left join lateral (
          select dd.member_name, dd.comment from approval_decisions dd
          where dd.request_id = r.id and dd.decision = 'reject'
          order by dd.position desc limit 1) d on true
        where r.organization_id = ${qualified(importJobs.organizationId)}
          and r.id = ${qualified(importJobs.lastApprovalRequestId)})`,
      total: sql<string | null>`${importJobs.summary}->>'total'`,
      itemCount: sql<number>`(select count(*)::int from boq_items b
        where b.organization_id = ${qualified(importJobs.organizationId)}
          and b.import_job_id = ${qualified(importJobs.id)})`,
      // What Undo would remove now (review 5), only once imported.
      undoTotal: sql<string | null>`case when ${importJobs.status} = 'imported' then (
        select coalesce(sum(b.amount), 0)::numeric(14, 2)::text from boq_items b
        where b.organization_id = ${qualified(importJobs.organizationId)}
          and b.import_job_id = ${qualified(importJobs.id)}) end`,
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

type LastRequestRow = {
  id: string
  status: string
  endedReason: string | null
  makerName: string
  at: string | null
  deciderName: string | null
  comment: string | null
}

/** A waiting job's request, or a staged one's last (only with `lastRequest`, so its maker's). */
function requestedOf(
  r: Pick<JobRecord, 'status' | 'requested'>,
  lastRequest: BoqImportJob['lastRequest'],
): Pick<BoqImportJob, 'requestedItems' | 'requestedTotal'> {
  const shown = r.status === 'waiting' || (r.status === 'staged' && lastRequest !== null)
  if (!shown || !r.requested) return { requestedItems: null, requestedTotal: null }
  return { requestedItems: r.requested.items, requestedTotal: r.requested.total }
}

/**
 * Why a staged job is staged again, for its maker only (a staged job is theirs alone): rejected
 * (by whom, with their comment), cancelled (by its maker), or expired (ran out, or went stale).
 */
function lastRequestOf(
  r: Pick<JobRecord, 'status' | 'createdByUserId' | 'lastRequest'>,
  ctx: Pick<ServiceContext, 'user'>,
): BoqImportJob['lastRequest'] {
  const last = r.lastRequest
  if (r.status !== 'staged' || !last || r.createdByUserId !== ctx.user.id || !last.at) return null
  if (last.status !== 'rejected' && last.status !== 'expired' && last.status !== 'cancelled') {
    return null
  }
  const by =
    last.status === 'rejected'
      ? last.deciderName
      : last.status === 'cancelled' && last.endedReason === 'maker'
        ? last.makerName
        : null
  return {
    requestId: last.id,
    status: last.status,
    by: by ? { name: by } : null,
    comment: last.status === 'rejected' ? last.comment : null,
    at: new Date(last.at).toISOString(),
  }
}

export function toJob(
  r: JobRecord,
  ctx: Pick<ServiceContext, 'member' | 'user'>,
  p: Pick<ProjectRecord, 'archivedAt' | 'entityArchived'>,
  now: Date,
): BoqImportJob {
  const lastRequest = lastRequestOf(r, ctx)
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
    undoTotal: r.undoTotal,
    undoUntil: r.undoUntil?.toISOString() ?? null,
    canUndo:
      r.status === 'imported' &&
      r.undoUntil !== null &&
      now <= r.undoUntil &&
      readOnlyReason(p) === null &&
      hasPermission(ctx.member.permissions, 'projects', 'edit'),
    editedSince: r.editedSince,
    approvalRequestId: r.approvalRequestId,
    lastRequest,
    ...requestedOf(r, lastRequest),
  }
}

export async function jobRow(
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
