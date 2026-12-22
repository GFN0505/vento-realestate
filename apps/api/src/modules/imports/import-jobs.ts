import { DISCARDED_IMPORT_DAYS, type ImportKind, STAGED_IMPORT_HOURS } from '@vento/shared'
import { and, asc, eq, inArray, lt, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { importJobRows, importJobs } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'

// Import jobs, whatever they import (decision 0033): availability, the caller's staged job,
// limits, discarding, and the sweep. Each kind (the BoQ first) adds its own checker and writer.

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** Staged jobs one person may have waiting in an organization, and the organization in all. */
export const MAX_STAGED_PER_PERSON = 3
export const MAX_STAGED_PER_ORGANIZATION = 20
/** What one job's staged rows may hold, in stored bytes (security H1). */
export const MAX_STAGED_BYTES = 8 * 1024 * 1024
/** Jobs the sweep handles per transaction, so a backlog never holds locks for long. */
export const SWEEP_BATCH = 500

export type ImportJob = typeof importJobs.$inferSelect

/** Excel import is its own plan feature (question 4): without it, every import is NOT_FOUND. */
export function assertImportAvailable(ctx: Pick<ServiceContext, 'features'>): void {
  if (!ctx.features.has('platform.import')) throw notFound()
}

/** A job of this organization and kind, or NOT_FOUND; `lock` takes it FOR UPDATE. */
export async function loadJob(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  kind: ImportKind,
  id: string,
  options: { lock?: boolean } = {},
): Promise<ImportJob> {
  const query = db
    .select()
    .from(importJobs)
    .where(
      and(
        eq(importJobs.organizationId, ctx.organizationId),
        eq(importJobs.kind, kind),
        eq(importJobs.id, id),
      ),
    )
  const [row] = options.lock ? await query.for('update') : await query
  if (!row) throw notFound()
  return row
}

/**
 * The caller's own job, still staged. Someone else's is NOT_FOUND (a staged import is its
 * creator's alone); the caller's own waiting for approval is CONFLICT `job_waiting` (its rows
 * are frozen until the request ends, decision 0038); one that moved on is `job_not_staged`.
 */
export function assertOwnStaged(job: ImportJob, ctx: Pick<ServiceContext, 'user'>): void {
  if (job.createdByUserId !== ctx.user.id) throw notFound()
  if (job.status === 'waiting') {
    throw conflict(
      'job_waiting',
      'This import is waiting for approval. Cancel the request to change it, or wait for the decision.',
    )
  }
  if (job.status !== 'staged') {
    throw conflict(
      'job_not_staged',
      job.status === 'discarded'
        ? 'This import was cancelled. Start again from the file.'
        : 'This file has already been imported.',
    )
  }
}

/** Marks the job used at `now`: the 24-hour discard counts from the last time it was touched. */
export async function touchJob(
  tx: DbOrTx,
  job: Pick<ImportJob, 'id' | 'organizationId'>,
  now: Date,
): Promise<void> {
  await tx
    .update(importJobs)
    .set({ updatedAt: now })
    .where(and(eq(importJobs.organizationId, job.organizationId), eq(importJobs.id, job.id)))
}

/** Staged → discarded, and its rows go (they're staging only). Idempotent. */
export async function discardJobs(
  tx: DbOrTx,
  organizationId: string,
  ids: readonly string[],
  now: Date,
): Promise<number> {
  if (ids.length === 0) return 0
  const discarded = await tx
    .update(importJobs)
    .set({ status: 'discarded', discardedAt: now })
    .where(
      and(
        eq(importJobs.organizationId, organizationId),
        inArray(importJobs.id, [...ids]),
        eq(importJobs.status, 'staged'),
      ),
    )
    .returning({ id: importJobs.id })
  if (discarded.length > 0) {
    await tx.delete(importJobRows).where(
      and(
        eq(importJobRows.organizationId, organizationId),
        inArray(
          importJobRows.jobId,
          discarded.map((d) => d.id),
        ),
      ),
    )
  }
  return discarded.length
}

const unusedSince = (now: Date) => new Date(now.getTime() - STAGED_IMPORT_HOURS * HOUR)

/**
 * Staged jobs untouched for 24 hours, discarded: one organization's (on the next start), or
 * every organization's when none is given.
 */
export async function discardUnused(
  tx: DbOrTx,
  now: Date,
  organizationId?: string,
): Promise<number> {
  const stale = await tx
    .select({ id: importJobs.id, organizationId: importJobs.organizationId })
    .from(importJobs)
    .where(
      and(
        organizationId ? eq(importJobs.organizationId, organizationId) : undefined,
        eq(importJobs.status, 'staged'),
        lt(importJobs.updatedAt, unusedSince(now)),
      ),
    )
    .orderBy(asc(importJobs.updatedAt))
    .limit(SWEEP_BATCH)
    .for('update', { skipLocked: true })
  const byOrg = new Map<string, string[]>()
  for (const s of stale) byOrg.set(s.organizationId, [...(byOrg.get(s.organizationId) ?? []), s.id])
  let n = 0
  for (const [org, ids] of byOrg) n += await discardJobs(tx, org, ids, now)
  return n
}

/**
 * CONFLICT `too_many_imports` when the person already has 3 imports staged or waiting for
 * approval in this organization, or the organization 20 staged (security H1). A person's
 * imports waiting for approval hold their rows too, so they count toward their own 3, and they
 * can free one by cancelling its request. They don't count toward the organization's 20 (security
 * L3): a request can wait up to 7 days, and a few slow approvals mustn't stop everyone else
 * importing. The caller has discarded what it replaces.
 */
export async function assertRoomForImport(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'user'>,
): Promise<void> {
  const [row] = await tx
    .select({
      mine: sql<number>`(count(*) filter (where ${importJobs.createdByUserId} = ${ctx.user.id}))::int`,
      staged: sql<number>`(count(*) filter (where ${importJobs.status} = 'staged'))::int`,
    })
    .from(importJobs)
    .where(
      and(
        eq(importJobs.organizationId, ctx.organizationId),
        inArray(importJobs.status, ['staged', 'waiting']),
      ),
    )
  if ((row?.mine ?? 0) >= MAX_STAGED_PER_PERSON) {
    throw conflict(
      'too_many_imports',
      `You have ${MAX_STAGED_PER_PERSON} imports waiting. Import or cancel one first.`,
    )
  }
  if ((row?.staged ?? 0) >= MAX_STAGED_PER_ORGANIZATION) {
    throw conflict(
      'too_many_imports',
      `${MAX_STAGED_PER_ORGANIZATION} imports are waiting in this organization. Ask colleagues to import or cancel theirs, or try again tomorrow.`,
    )
  }
}

/** BAD_REQUEST `import_too_large` once a job's staged rows pass 8 MB. */
export async function assertStagedSize(tx: DbOrTx, job: Pick<ImportJob, 'id' | 'organizationId'>) {
  const [row] = await tx
    .select({
      bytes: sql<number>`coalesce(sum(pg_column_size(${importJobRows.cells})), 0)::bigint`,
    })
    .from(importJobRows)
    .where(
      and(eq(importJobRows.organizationId, job.organizationId), eq(importJobRows.jobId, job.id)),
    )
  if (Number(row?.bytes ?? 0) > MAX_STAGED_BYTES) {
    throw badRequest(
      'import_too_large',
      'This file holds too much text to import in one go. Split it in two and import each part.',
    )
  }
}

/**
 * The daily `imports sweep`, in batches of 500 a transaction (as `approvals expire`): discards
 * staged jobs unused for 24 hours in every organization, then deletes jobs discarded over 7 days
 * ago (their rows go with them). Imported and undone jobs are kept, and so are jobs waiting for
 * approval (decision 0038): they're never staged, so never discarded, until their request ends
 * and gives them 24 fresh hours. Concurrent sweeps skip each other's rows.
 */
export async function sweepImports(
  db: DbOrTx,
  now: Date,
): Promise<{ discarded: number; deleted: number }> {
  let discarded = 0
  for (;;) {
    const n = await db.transaction((tx) => discardUnused(tx, now))
    discarded += n
    if (n < SWEEP_BATCH) break
  }
  let deleted = 0
  for (;;) {
    const n = await db.transaction(async (tx) => {
      const old = await tx
        .select({ id: importJobs.id })
        .from(importJobs)
        .where(
          and(
            eq(importJobs.status, 'discarded'),
            lt(importJobs.discardedAt, new Date(now.getTime() - DISCARDED_IMPORT_DAYS * DAY)),
          ),
        )
        .limit(SWEEP_BATCH)
        .for('update', { skipLocked: true })
      if (old.length === 0) return 0
      await tx.delete(importJobs).where(
        inArray(
          importJobs.id,
          old.map((o) => o.id),
        ),
      )
      return old.length
    })
    deleted += n
    if (n < SWEEP_BATCH) break
  }
  return { discarded, deleted }
}

/** Rows received so far. */
export async function receivedRows(
  db: DbOrTx,
  job: Pick<ImportJob, 'id' | 'organizationId'>,
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(importJobRows)
    .where(
      and(eq(importJobRows.organizationId, job.organizationId), eq(importJobRows.jobId, job.id)),
    )
  return row?.n ?? 0
}
