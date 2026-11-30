import type { evidenceLinkInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { milestoneEvidence, projectMilestones, projects } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { type DownloadLink, signDownload } from '@/modules/files/files.records'
import { projectScope, projectTarget } from './project-access'

// Milestone evidence links (decision 0025): a 5-minute link for anyone who can view the
// project, also archived ones; scope through the project, so another company's or
// organization's file is NOT_FOUND. Each link issued is audited in the same transaction (audit
// log only, never Activity), and never names the file.

export async function evidenceLink(
  ctx: ServiceContext,
  input: z.output<typeof evidenceLinkInput>,
): Promise<DownloadLink> {
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        projectId: projects.id,
        projectName: projects.name,
        entityId: projects.entityId,
        milestoneName: projectMilestones.name,
      })
      .from(milestoneEvidence)
      .innerJoin(
        projectMilestones,
        and(
          eq(projectMilestones.organizationId, milestoneEvidence.organizationId),
          eq(projectMilestones.id, milestoneEvidence.milestoneId),
        ),
      )
      .innerJoin(
        projects,
        and(
          eq(projects.organizationId, projectMilestones.organizationId),
          eq(projects.id, projectMilestones.projectId),
        ),
      )
      .where(
        and(
          projectScope(ctx),
          eq(milestoneEvidence.milestoneId, input.milestoneId),
          eq(milestoneEvidence.fileId, input.fileId),
        ),
      )
    if (!row) throw notFound()
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.file.link_issued',
      actor: actorOf(ctx),
      target: projectTarget({ id: row.projectId, name: row.projectName }),
      metadata: {
        entityId: row.entityId,
        milestoneId: input.milestoneId,
        fileId: input.fileId,
        disposition: input.disposition,
      },
    })
    return signDownload({ ...ctx, db: tx }, input.fileId, {
      purpose: 'milestone_evidence',
      disposition: input.disposition,
      filename: `${row.projectName} · ${row.milestoneName} · evidence`,
    })
  })
}
