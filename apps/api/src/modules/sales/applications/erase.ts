import { APPLICATION_ERASE_AFTER_DAYS, type ApplicationErasedReason } from '@vento/shared'
import { and, asc, eq, gt, inArray, isNull, lte, or, type SQL, sql } from 'drizzle-orm'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { projects, salesApplicationDetails, salesApplications } from '@/db/schema'
import { logger } from '@/lib/logger'
import { type AuditActor, recordAudit } from '@/modules/audit/audit.service'
import { releaseReviewFiles } from '@/modules/files/files.records'
import {
  type ApplicationRecord,
  applicationMetadata,
  applicationTarget,
} from './application-access'

// Erasure (owner, question 5 and 14 Dec 2026; NDPA storage limitation): what a person gave on an
// application goes, what happened stays (number, status, dates, decline reason, who decided, and
// why it was erased). *Asked us to stop* erases at once on Decline; the sales sweep erases, 90
// days on, declined applications, submissions nobody reviewed (they stay `submitted`: "Not
// reviewed in time") and the prefill of expired and withdrawn links. Nothing here decides an
// application: it only removes data.

/**
 * In the caller's transaction, with the application locked and ended (declined, expired or
 * withdrawn) or left unreviewed: marks it erased with `reason` and clears the prefill and the
 * decline note, deletes its details (the guard allows that only now) and releases its files held
 * for review for the files sweep. Audits `sales.application.erased` with counts and the reason
 * only. Returns false when it was erased already.
 */
export async function eraseApplication(
  tx: DbOrTx,
  app: Pick<
    ApplicationRecord,
    'id' | 'organizationId' | 'number' | 'projectId' | 'entityId' | 'erasedAt'
  >,
  projectName: string,
  actor: AuditActor,
  now: Date,
  reason: ApplicationErasedReason,
): Promise<boolean> {
  if (app.erasedAt) return false
  await tx
    .update(salesApplications)
    .set({
      erasedAt: now,
      erasedReason: reason,
      prefillName: null,
      prefillPhone: null,
      declineNote: null,
      version: sql`${salesApplications.version} + 1`,
      updatedAt: now,
    })
    .where(
      and(
        eq(salesApplications.organizationId, app.organizationId),
        eq(salesApplications.id, app.id),
      ),
    )
  const removed = await tx
    .delete(salesApplicationDetails)
    .where(
      and(
        eq(salesApplicationDetails.organizationId, app.organizationId),
        eq(salesApplicationDetails.applicationId, app.id),
      ),
    )
    .returning({
      idScanFileId: salesApplicationDetails.idScanFileId,
      cacFileId: salesApplicationDetails.cacFileId,
    })
  const fileIds = removed.flatMap((d) =>
    [d.idScanFileId, d.cacFileId].filter((v): v is string => v !== null),
  )
  const released = await releaseReviewFiles(tx, app.organizationId, fileIds)
  await recordAudit(tx, {
    organizationId: app.organizationId,
    action: 'sales.application.erased',
    actor,
    target: applicationTarget(app, projectName),
    metadata: {
      ...applicationMetadata(app),
      reason,
      hadDetails: removed.length > 0,
      filesReleased: released,
    },
    at: now,
  })
  return true
}

/**
 * The links this application replaced, one after another through Send again (each withdrawn or
 * expired), locked in id order, so *Asked us to stop* leaves no earlier prefill behind (review:
 * chain erasure). Same organization and project by construction.
 */
export async function lockPredecessors(
  tx: DbOrTx,
  app: Pick<ApplicationRecord, 'organizationId' | 'replacesApplicationId'>,
): Promise<ApplicationRecord[]> {
  if (!app.replacesApplicationId) return []
  const chain = await tx.execute<{ id: string }>(sql`
    with recursive chain(id, replaces) as (
      select a.id, a.replaces_application_id from sales_applications a
        where a.organization_id = ${app.organizationId} and a.id = ${app.replacesApplicationId}
      union
      select a.id, a.replaces_application_id from sales_applications a
        join chain c on a.organization_id = ${app.organizationId} and a.id = c.replaces
    )
    select id from chain`)
  const ids = chain.rows.map((r) => r.id)
  if (ids.length === 0) return []
  return tx
    .select()
    .from(salesApplications)
    .where(
      and(
        eq(salesApplications.organizationId, app.organizationId),
        inArray(salesApplications.id, ids),
      ),
    )
    .orderBy(salesApplications.id)
    .for('update')
}

const BATCH = 100
const DAY_MS = 24 * 60 * 60 * 1000

type Pass = { reason: ApplicationErasedReason; due: (cutoff: Date) => SQL }

const a = salesApplications
const holdsPrefill = or(sql`${a.prefillName} is not null`, sql`${a.prefillPhone} is not null`)

/** Each pass matches one partial index (0065, 0067): what is due, and why it goes. */
const PASSES: readonly Pass[] = [
  {
    reason: 'declined',
    due: (cutoff) =>
      and(eq(a.status, 'declined'), isNull(a.erasedAt), lte(a.decidedAt, cutoff)) as SQL,
  },
  {
    reason: 'not_reviewed',
    due: (cutoff) =>
      and(eq(a.status, 'submitted'), isNull(a.erasedAt), lte(a.submittedAt, cutoff)) as SQL,
  },
  {
    reason: 'link_ended',
    due: (cutoff) =>
      and(
        eq(a.status, 'expired'),
        isNull(a.erasedAt),
        holdsPrefill,
        lte(a.expiresAt, cutoff),
      ) as SQL,
  },
  {
    reason: 'link_ended',
    due: (cutoff) =>
      and(
        eq(a.status, 'withdrawn'),
        isNull(a.erasedAt),
        holdsPrefill,
        lte(a.withdrawnAt, cutoff),
      ) as SQL,
  },
]

export type EraseDueOptions = {
  /** Tests pass a small page, so "more than one batch" needs a handful of rows. */
  batchSize?: number
  /** Tests swap the row's erasure to prove one failure doesn't stop the run. */
  eraseRow?: typeof eraseApplication
}

/** A Postgres error code or the error's class: never its message (it may quote a value). */
function errorCode(error: unknown): string {
  const code =
    (error as { code?: unknown; cause?: { code?: unknown } }).code ??
    (error as { cause?: { code?: unknown } }).cause?.code
  if (typeof code === 'string') return code
  return error instanceof Error ? error.name : 'unknown'
}

/**
 * The `sales sweep` part: across organizations, as System, erases what has been kept 90 days
 * (APPLICATION_ERASE_AFTER_DAYS): declined applications, submissions nobody reviewed, and the
 * name and phone on expired and withdrawn links. 100 per transaction, each row locked SKIP
 * LOCKED (one being accepted or declined right now is left to that, and re-checked next run),
 * each in its own savepoint: a row that fails is logged by id and error code and left for the
 * next run, and the rest go on. Pages by id, so a row is tried once a run. Idempotent. Returns
 * how many were erased.
 */
export async function eraseDueApplications(
  db: DbOrTx,
  now: Date,
  { batchSize = BATCH, eraseRow = eraseApplication }: EraseDueOptions = {},
): Promise<number> {
  const cutoff = new Date(now.getTime() - APPLICATION_ERASE_AFTER_DAYS * DAY_MS)
  let total = 0
  for (const pass of PASSES) {
    let after = '00000000-0000-0000-0000-000000000000'
    for (;;) {
      const batch = await db.transaction(async (tx) => {
        const due = await tx
          .select({
            id: a.id,
            organizationId: a.organizationId,
            number: a.number,
            projectId: a.projectId,
            entityId: a.entityId,
            erasedAt: a.erasedAt,
            projectName: projects.name,
          })
          .from(a)
          .innerJoin(
            projects,
            and(eq(projects.organizationId, a.organizationId), eq(projects.id, a.projectId)),
          )
          .where(and(pass.due(cutoff), gt(a.id, after)))
          .orderBy(asc(a.id))
          .limit(batchSize)
          .for('update', { of: a, skipLocked: true })
        let erased = 0
        for (const app of due) {
          try {
            const done = await tx.transaction((row) =>
              eraseRow(row, app, app.projectName, SYSTEM_ACTOR, now, pass.reason),
            )
            if (done) erased++
          } catch (error) {
            logger.warn('application_erase_failed', {
              applicationId: app.id,
              organizationId: app.organizationId,
              code: errorCode(error),
            })
          }
        }
        return { ids: due.map((r) => r.id), erased }
      })
      total += batch.erased
      const last = batch.ids.at(-1)
      if (batch.ids.length < batchSize || !last) break
      after = last
    }
  }
  return total
}
