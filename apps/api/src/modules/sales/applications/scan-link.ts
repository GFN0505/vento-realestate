import {
  type ApplicationScanLinkInput,
  applicationRef,
  KYC_DOCUMENT_KIND_LABELS,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { salesApplicationDetails } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { type DownloadLink, signDownload } from '@/modules/files/files.records'
import { loadProject } from '@/modules/projects/project-access'
import { applicationMetadata, applicationTarget, loadApplication } from './application-access'

// The review's **View** on a scan (plan §4–§6; sales.view and compliance.edit, checked by the
// router): a 5-minute link to a file still held for review, always a download. Files from
// strangers aren't malware-scanned yet (slice 4 question 3: a release condition), so the browser
// never opens one inline (signDownload refuses it). The link is audited in the same transaction;
// its file name is the reference, never the applicant's name.

/** NOT_FOUND once the file is released (accepted) or erased, or the application is out of scope. */
export async function applicationScanLink(
  ctx: ServiceContext,
  input: ApplicationScanLinkInput,
): Promise<DownloadLink> {
  return ctx.db.transaction(async (tx) => {
    const app = await loadApplication(tx, ctx, input.id)
    const [d] = await tx
      .select({
        idScanFileId: salesApplicationDetails.idScanFileId,
        cacFileId: salesApplicationDetails.cacFileId,
      })
      .from(salesApplicationDetails)
      .where(
        and(
          eq(salesApplicationDetails.organizationId, ctx.organizationId),
          eq(salesApplicationDetails.applicationId, app.id),
        ),
      )
    const fileId = input.kind === 'id_scan' ? d?.idScanFileId : d?.cacFileId
    if (!fileId || app.status !== 'submitted' || app.erasedAt) throw notFound()
    const project = await loadProject(tx, ctx, app.projectId)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.file.link_issued',
      actor: actorOf(ctx),
      target: applicationTarget(app, project.name),
      metadata: { ...applicationMetadata(app), fileId, kind: input.kind },
    })
    return signDownload({ ...ctx, db: tx }, fileId, {
      purpose: 'application_document',
      disposition: 'attachment',
      filename: `${applicationRef(app.number)} · ${KYC_DOCUMENT_KIND_LABELS[input.kind]}`,
    })
  })
}
