import { type ApplicationDetail, type declineApplicationInput, hasPermission } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { salesApplicationDetails, salesApplications } from '@/db/schema'
import { conflict, forbidden } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadProject } from '@/modules/projects/project-access'
import { applicationMetadata, applicationTarget, loadApplication } from './application-access'
import { eraseApplication, lockPredecessors } from './erase'
import { applicationDetailOf } from './review-read'

// Decline (plan §4, sales.edit): a reason code and an optional note (required for Other). The
// applicant isn't told; a new link can be sent. *Asked us to stop* erases at once (owner,
// question 5): the details and files go, the prefill and note are cleared, and what happened
// (status, dates, reason, who decided) stays.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features' | 'user'>

/**
 * Erasing at once someone who declared public office (a PEP) needs Compliance edit as well as
 * Sales edit (security review M2): until counsel confirms what the MLPPA asks us to keep for a
 * declined applicant, a compliance officer decides it (decision 0047).
 */
async function assertMayErase(tx: DbOrTx, ctx: Ctx, applicationId: string): Promise<void> {
  if (hasPermission(ctx.member.permissions, 'compliance', 'edit')) return
  const [details] = await tx
    .select({ pep: salesApplicationDetails.pep })
    .from(salesApplicationDetails)
    .where(
      and(
        eq(salesApplicationDetails.organizationId, ctx.organizationId),
        eq(salesApplicationDetails.applicationId, applicationId),
      ),
    )
  if (details?.pep) {
    throw forbidden(
      'compliance_needed',
      'This applicant declared public office, so only someone who can edit Compliance can erase their details now. Decline with another reason, or ask them.',
    )
  }
}

export async function declineApplication(
  ctx: Ctx,
  input: z.output<typeof declineApplicationInput>,
  now: Date = new Date(),
): Promise<ApplicationDetail> {
  return ctx.db.transaction(async (tx) => {
    const peek = await loadApplication(tx, ctx, input.id)
    // Project first (the lock order). Declining is fine on a read-only project: nothing is sold.
    const project = await loadProject(tx, ctx, peek.projectId, { lock: true })
    const app = await loadApplication(tx, ctx, input.id, { lock: true })
    if (app.status !== 'submitted') {
      throw conflict(
        'not_submitted',
        'This application has already been decided. Refresh to see it.',
      )
    }
    if (app.version !== input.expectedVersion) {
      throw conflict(
        'stale',
        'Someone changed this application a moment ago. Check it, then try again.',
      )
    }
    const erase = input.reason === 'asked_to_stop'
    if (erase) await assertMayErase(tx, ctx, app.id)
    await tx
      .update(salesApplications)
      .set({
        status: 'declined',
        decidedAt: now,
        decidedByUserId: ctx.user.id,
        declineReason: input.reason,
        declineNote: erase ? null : (input.note ?? null),
        version: sql`${salesApplications.version} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(salesApplications.organizationId, ctx.organizationId),
          eq(salesApplications.id, app.id),
        ),
      )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.application.declined',
      actor: actorOf(ctx),
      target: applicationTarget(app, project.name),
      // The reason code only: the note may hold personal data.
      metadata: { ...applicationMetadata(app), reason: input.reason, hasNote: Boolean(input.note) },
      at: now,
    })
    if (erase) {
      const declined = await loadApplication(tx, ctx, app.id, { lock: true })
      // The earlier links it replaced hold the same person's prefill: erased with it.
      for (const earlier of await lockPredecessors(tx, declined)) {
        await eraseApplication(tx, earlier, project.name, actorOf(ctx), now)
      }
      await eraseApplication(tx, declined, project.name, actorOf(ctx), now)
    }
    return applicationDetailOf(tx, ctx, app.id, now)
  })
}
