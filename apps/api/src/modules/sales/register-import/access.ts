import {
  hasPermission,
  lagosTodayIso,
  REGISTER_PAID_FIELDS,
  type RegisterMapping,
} from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { badRequest, conflict, forbidden, notFound } from '@/lib/errors'
import { assertOwnStaged, type ImportJob, loadJob } from '@/modules/imports/import-jobs'
import { holdBooks } from '@/modules/ledger/seam'
import { loadProject } from '@/modules/projects/project-access'

// Who may run a sales register import, and the locks every step takes (Sales slice 5 plan §5,
// §6; decision 0048). Lock order, as every sale: the company's posting lock (shared; paid to
// date posts once the books have started, Finance slice 2 plan §10), the project, then the job,
// then (commit) the contact keys; Undo goes on to units, buyers, their KYC and the subscriptions.

export const KIND = 'sales_register' as const

export const OWNER_OR_ADMIN =
  'Only owners and admins can import sales or undo an import. Ask an owner or admin.'

/**
 * Owners and Admins only (owner, 14 Dec 2026): an imported sale is active without the KYC gate.
 * The router checks it too; the service repeats it so no other caller can skip it.
 */
export function assertOwnerOrAdmin(ctx: Pick<ServiceContext, 'member'>): void {
  const key = ctx.member.roleKey
  if (key !== 'owner' && key !== 'admin') throw forbidden('owner_or_admin_only', OWNER_OR_ADMIN)
}

/** Lagos today, and the Lagos day the import started (only sales before it are imported). */
export type At = { now: Date; today: string; importDay: string }

export function atOf(now: Date, job: Pick<ImportJob, 'createdAt'>): At {
  return { now, today: lagosTodayIso(now), importDay: lagosTodayIso(job.createdAt) }
}

/** Paid-to-date columns are mapped. */
export function paidMapped(mapping: unknown): boolean {
  const m = (mapping ?? {}) as RegisterMapping
  return REGISTER_PAID_FIELDS.some((f) => Boolean(m[f]))
}

/** Bringing paid to date needs Finance available and Finance create (plan question 1). */
export function paidAllowed(ctx: Pick<ServiceContext, 'features' | 'member'>): boolean {
  return ctx.features.has('finance') && hasPermission(ctx.member.permissions, 'finance', 'create')
}

/** BAD_REQUEST `paid_to_date_not_allowed` when the job brings paid to date and that is no longer allowed. */
export function assertPaidAllowed(
  ctx: Pick<ServiceContext, 'features' | 'member'>,
  mapping: unknown,
): void {
  if (paidMapped(mapping) && !paidAllowed(ctx)) {
    throw badRequest(
      'paid_to_date_not_allowed',
      'Only people who record receipts import paid to date.',
    )
  }
}

/** A sales register job of this organization (NOT_FOUND otherwise), its project in scope. */
export async function loadRegisterJob(
  db: DbOrTx,
  ctx: ServiceContext,
  jobId: string,
  options: { lock?: boolean } = {},
): Promise<ImportJob> {
  const job = await loadJob(db, ctx, KIND, jobId, options)
  if (!job.projectId) throw notFound()
  // The project still in scope (a limit can change while a preview is open).
  await loadProject(db, ctx, job.projectId)
  return job
}

/** The caller's staged job, locked, on a project in scope. */
export async function ownStaged(tx: DbOrTx, ctx: ServiceContext, jobId: string) {
  const job = await loadRegisterJob(tx, ctx, jobId, { lock: true })
  assertOwnStaged(job, ctx)
  return job
}

/** The job's project, locked first, then the job (the order every sale and import takes). */
export async function lockProjectAndJob(tx: DbOrTx, ctx: ServiceContext, jobId: string) {
  const peek = await loadJob(tx, ctx, KIND, jobId)
  if (!peek.projectId) throw notFound()
  const company = await loadProject(tx, ctx, peek.projectId)
  await holdBooks(tx, ctx.organizationId, company.entityId)
  const project = await loadProject(tx, ctx, peek.projectId, { lock: true })
  const job = await loadJob(tx, ctx, KIND, jobId, { lock: true })
  return { project, job }
}

/** Every declared row arrived (CONFLICT `rows_missing`). */
export function assertAllArrived(received: number, job: Pick<ImportJob, 'rowCount'>): void {
  if (received < job.rowCount) {
    throw conflict(
      'rows_missing',
      `Only ${received.toLocaleString('en-NG')} of ${plural(job.rowCount, 'row', 'rows')} arrived. Send the file again.`,
    )
  }
}

export const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? one : many}`
