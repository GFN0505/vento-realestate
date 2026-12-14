import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { salesApplicationDetails, salesApplications } from '@/db/schema'
import { type AuditActor, recordAudit } from '@/modules/audit/audit.service'
import { releaseReviewFiles } from '@/modules/files/files.records'
import {
  type ApplicationRecord,
  applicationMetadata,
  applicationTarget,
} from './application-access'

// Erasure (owner, question 5; NDPA storage limitation): what a person gave on an application goes,
// what happened stays (number, status, dates, decline reason, who decided). *Asked us to stop*
// erases at once on Decline; the 90-day erasure of declined, expired and withdrawn applications
// runs from the sales sweep (PR 3). Nothing here decides an application: it only removes data.

/**
 * In the caller's transaction, with the application locked and ended (declined, expired or
 * withdrawn): marks it erased and clears the prefill and the decline note, deletes its details
 * (the guard allows that only now) and releases its files held for review for the files sweep.
 * Audits `sales.application.erased` with no values. Returns false when it was erased already.
 */
export async function eraseApplication(
  tx: DbOrTx,
  app: ApplicationRecord,
  projectName: string,
  actor: AuditActor,
  now: Date,
): Promise<boolean> {
  if (app.erasedAt) return false
  await tx
    .update(salesApplications)
    .set({
      erasedAt: now,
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
      hadDetails: removed.length > 0,
      filesReleased: released,
    },
    at: now,
  })
  return true
}
